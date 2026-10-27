import { t } from './locale';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { LRUCache } from 'lru-cache';
import { z } from 'zod';
import type { ReadResult } from '@musicfs/plugin-api';
import type { ReadCacheManager, ReadCacheSettings, ReadCacheStatus } from '../../contracts/read-cache';
import { LibraryError, type Description, type FileDescription, type FileView } from '../../core/library';
import { createMountFileView } from './mount-file-view';
import { SourceError } from '../../core/sources';
import { createDav, type ReadCredentials } from '../../transport/dav';
import { MountError, writePrivateJson, type RcloneControl } from './rclone-control';
import { CACHE_YEAR_HOURS, SHARED_READ_CACHE_MIB } from '../../contracts/cache-defaults';
import { getLogger, withContext } from '@logtape/logtape';
import { trackRead } from '../../application/read-stream';
import { observeFetch } from '../../infrastructure/io-diagnostics';

const settingsSchema = z.object({ maxMiB: z.number().int().min(0).max(1_048_576), maxAgeHours: z.number().int().min(0).max(2_147_483) }).strict();
const storedSettingsSchema = settingsSchema.extend({ cacheDefaultsVersion: z.literal(1).optional() });
const defaults: ReadCacheSettings = { maxMiB: SHARED_READ_CACHE_MIB, maxAgeHours: CACHE_YEAR_HOURS };
const remote = 'musicfs_shared_reads';
const logger = getLogger(['musicfs', 'io', 'cache']);
const cacheFetch = observeFetch(fetch, 'cache', process.env);
const fixedTime = '2000-01-01T00:00:00.000Z';
const directory = (path: string): Description => ({ kind: 'directory', path, name: path.split('/').at(-1) ?? '', etag: path, modifiedAt: fixedTime });
const bucketNames = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const statsSchema = z.object({ opt: z.object({ CacheMode: z.union([z.literal('full'), z.literal('off'), z.literal(0), z.literal(3)]) }),
  diskCache: z.object({ path: z.string(), bytesUsed: z.number().nonnegative(), files: z.number().nonnegative() }).optional() });

/** Desktop adapter: immutable file keys and read gates here; sparse storage/eviction stay in rclone. */
export async function createDesktopReadCache(input: {
  directory: string; controlDirectory: string; control: RcloneControl; view: FileView;
  current(file: FileDescription): boolean | Promise<boolean>;
}): Promise<ReadCacheManager & { files: FileView; mountConnection: ReadCredentials & { url: string }; prepareQuit(): () => void; close(): Promise<void> }> {
  await mkdir(input.directory, { recursive: true });
  const settingsPath = join(input.directory, 'settings.json');
  let settings: ReadCacheSettings;
  const persistSettings = (value: ReadCacheSettings) => writePrivateJson(settingsPath, { ...value, cacheDefaultsVersion: 1 });
  try {
    const saved = storedSettingsSchema.parse(JSON.parse(await readFile(settingsPath, 'utf8')));
    settings = { maxMiB: saved.maxMiB, maxAgeHours: saved.cacheDefaultsVersion === undefined && saved.maxAgeHours === 168 ? CACHE_YEAR_HOURS : saved.maxAgeHours };
    if (saved.cacheDefaultsVersion === undefined) await persistSettings(settings);
  }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw new MountError('mount_failed', t("WebDAV 读取缓存设置无法读取，请保留数据并检查设置文件。"));
    settings = { ...defaults }; await persistSettings(settings);
  }
  const mounted = createMountFileView({ path: join(input.directory, 'mount-file-versions.sqlite'), view: input.view });
  const cacheDirectory = join(input.controlDirectory, 'cache', 'vfs', remote);
  const credentials = { username: 'musicfs-cache', password: crypto.randomUUID() + crypto.randomUUID() };
  const entries = new LRUCache<string, FileDescription>({ max: 8192 });
  const pinned = new Map<string, { file: FileDescription; readers: number; controller: AbortController; failure?: unknown }>();
  const failures = new LRUCache<string, LibraryError>({ max: 1024 });
  let running: { id: string; address: string } | undefined;
  let starting: Promise<void> | undefined;
  let sourceReads = 0;
  let active = 0, closed = false, remoteCreated = false, accepting = true;
  let management: Promise<unknown> = Promise.resolve();
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = management.then(work); management = next.catch(() => {}); return next;
  };
  const assertCurrent = async (file: FileDescription, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (!await input.current(file)) throw new LibraryError('stale_call', 'Source changed before cached audio request');
    signal.throwIfAborted();
  };
  const keyFor = (file: FileDescription) => {
    const { stamp, fileRef, content } = file.handle;
    return new Bun.CryptoHasher('sha256').update(JSON.stringify([stamp.id, stamp.epoch, stamp.pluginId, stamp.pluginRevision,
      stamp.pluginGeneration, fileRef, content.contentId, content.size, content.mediaType])).digest('hex');
  };
  const retire = (file: FileDescription) => {
    const key = keyFor(file);
    entries.delete(key);
    failures.set(key, new LibraryError('stale_call', 'Cached source generation is no longer active'));
    // This immutable URL can never become valid again. A 503 invites native
    // range retries against the same obsolete handle instead of a fresh file.
    return new LibraryError('not_found', 'Cached source generation is no longer active');
  };
  const lookup = async (path: string, signal: AbortSignal) => {
    const parts = path.split('/').filter(Boolean), key = parts[2];
    const file = key && (pinned.get(key)?.file ?? entries.get(key));
    if (!file || parts.length !== 3 || parts[1] !== key!.slice(0, 2)) throw new LibraryError('not_found', 'Cached file is not active');
    signal.throwIfAborted();
    if (!await input.current(file)) throw retire(file);
    signal.throwIfAborted();
    return { ...file, path, name: key!, modifiedAt: fixedTime };
  };
  const internalView: FileView = {
    async stat(entry, signal) {
      const path = typeof entry === 'string' ? entry : entry.path;
      if (!path.startsWith('/__reads')) return mounted.files.stat(entry, signal);
      if (path === '/__reads' || /^\/__reads\/[a-f0-9]{2}$/.test(path)) return directory(path);
      return lookup(path, signal);
    },
    async list(path, signal) {
      if (!path.startsWith('/__reads')) return mounted.files.list(path, signal);
      if (path === '/__reads') return bucketNames.map(name => ({ kind: 'directory', path: `${path}/${name}`, name, modifiedAt: fixedTime }));
      const bucket = path.split('/')[2];
      const keys = new Set([...entries.keys(), ...pinned.keys()]);
      return [...keys].filter(key => key.startsWith(bucket ?? '!')).map(name => ({ kind: 'file', path: `${path}/${name}`, name, modifiedAt: fixedTime }));
    },
    async statMany(items, signal) {
      const ordinary = items.filter(item => !item.path.startsWith('/__reads'));
      const result = new Map(ordinary.length ? await mounted.files.statMany(ordinary, signal) : []);
      for (const item of items) if (item.path.startsWith('/__reads')) {
        try { result.set(item, await internalView.stat(item, signal)); }
        catch (error) { signal.throwIfAborted(); result.set(item, error instanceof Error ? error : new Error('Cached file unavailable')); }
      }
      return result;
    },
    async open(file, range, signal) {
      if (!accepting || closed) throw new LibraryError('source_failed', 'Desktop is stopping');
      const internal = file.path.startsWith('/__reads/');
      const resourceKey = keyFor(file);
      const demand = internal ? pinned.get(resourceKey) : undefined;
      if (internal && (!demand || demand.controller.signal.aborted)) throw new LibraryError('not_found', 'Cached read has no active consumer');
      const linked = demand ? AbortSignal.any([signal, demand.controller.signal]) : signal;
      sourceReads++;
      let finished = false;
      const finish = () => { if (!finished) { finished = true; sourceReads--; } };
      const fail = (error: unknown) => {
        if (demand && !linked.aborted) { demand.failure = error; demand.controller.abort(error); }
      };
      try {
        logger.debug('Cache requested source bytes', { resourceKey, fileBytes: file.handle.content.size,
          requestedBytes: range ? range.end - range.start + 1 : file.handle.content.size,
          ...(range ? { rangeStart: range.start, rangeEnd: range.end } : {}) });
        const result = await withContext({ resourceKey }, () => input.view.open(file, range, linked));
        if (linked.aborted) { await result.body.cancel(linked.reason).catch(() => {}); linked.throwIfAborted(); }
        return trackRead(result, linked, error => { if (error !== undefined) fail(error); finish(); });
      }
      catch (error) {
        fail(error); finish();
        if (internal && (error instanceof LibraryError || error instanceof SourceError) && error.code === 'stale_call'
          && !await input.current(file)) throw retire(file);
        if (error instanceof LibraryError) failures.set(resourceKey, error);
        throw error;
      }
    }
  };
  const gateway = createDav(internalView, credentials);
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: gateway.fetch });
  const stop = async () => {
    if (starting) await starting;
    if (running) { await input.control.call('serve/stop', { id: running.id }); running = undefined; }
    if (remoteCreated) { await input.control.removeRemote(remote); remoteCreated = false; }
  };
  const ensure = async () => {
    if (closed) throw new LibraryError('source_failed', 'Read cache is closed');
    if (running) return;
    if (starting) return starting;
    starting = (async () => {
      // A backend crash can leave its RC child and cached serve alive. Stop only
      // this module's old remote before replacing its now-dead loopback origin.
      const previous = await input.control.call<{ list: { id: string; params: { fs?: string } }[] }>('serve/list');
      for (const item of previous.list) if (item.params.fs === `${remote}:`) await input.control.call('serve/stop', { id: item.id });
      await input.control.call('config/create', { name: remote, type: 'webdav', parameters: {
        url: new URL('/dav/__reads/', server.url).href, vendor: 'rclone', user: credentials.username, pass: credentials.password },
        opt: { obscure: true, nonInteractive: true } });
      remoteCreated = true;
      const reservation = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(null) });
      const port = reservation.port; await reservation.stop(true);
      const started = await input.control.call<{ id: string; addr: string }>('serve/start', { type: 'webdav', fs: `${remote}:`, addr: `127.0.0.1:${port}`,
        _config: { BufferSize: 128 * 1024, LowLevelRetries: 1 }, vfsOpt: { ReadOnly: true, CacheMode: 'full',
          CacheMaxSize: settings.maxMiB * 1024 * 1024, CacheMaxAge: settings.maxAgeHours === 0 ? 'off' : `${settings.maxAgeHours}h`,
          ReadAhead: 0, HandleCaching: '0s', ChunkSize: 1024 * 1024, ChunkSizeLimit: -1, ChunkStreams: 0, DirCacheTime: `${CACHE_YEAR_HOURS}h` } });
      running = { id: started.id, address: `http://${started.addr}` };
    })();
    try { await starting; } finally { starting = undefined; }
  };
  const inspect = async (): Promise<ReadCacheStatus> => {
    const result: ReadCacheStatus = { settings: { ...settings }, actualMode: settings.maxMiB === 0 ? 'off' : null,
      state: 'inactive', directory: cacheDirectory, bytesUsed: null, files: null, sampledAt: new Date().toISOString(), message: null };
    if (!running) return result;
    try {
      const stats = statsSchema.parse(await input.control.call('vfs/stats', { fs: `${remote}:` }));
      result.state = 'active'; result.actualMode = stats.opt.CacheMode === 3 || stats.opt.CacheMode === 'full' ? 'full' : 'off';
      if (stats.diskCache) { result.directory = stats.diskCache.path; result.bytesUsed = stats.diskCache.bytesUsed; result.files = stats.diskCache.files; }
    } catch { result.state = 'unavailable'; result.message = t("原生缓存状态暂不可用，请稍后查询。"); }
    return result;
  };
  const assertIdle = () => { if (active || sourceReads) throw new MountError('mount_busy', t("仍有 WebDAV 音频正在读取，请停止播放或扫描后重试。")); };
  const files: FileView = { ...input.view, async open(file, range, signal): Promise<ReadResult> {
    if (!accepting) throw new LibraryError('source_failed', 'Desktop is stopping');
    const key = settings.maxMiB === 0 ? undefined : keyFor(file);
    logger.debug('Audio read selected', { cache: key === undefined ? 'bypass' : 'native', ...(key ? { resourceKey: key } : {}),
      fileBytes: file.handle.content.size, requestedBytes: range ? range.end - range.start + 1 : file.handle.content.size,
      ...(range ? { rangeStart: range.start, rangeEnd: range.end } : {}), activeReaders: active + 1 });
    active++;
    if (key !== undefined) {
      const old = pinned.get(key);
      if (old) old.readers++;
      else pinned.set(key, { file, readers: 1, controller: new AbortController() });
    }
    const demand = key === undefined ? undefined : pinned.get(key)!;
    const linked = demand ? AbortSignal.any([signal, demand.controller.signal]) : signal;
    let released = false;
    const release = () => {
      if (released) return; released = true; active--;
      signal.removeEventListener('abort', release);
      if (key !== undefined) {
        if (--demand!.readers === 0) {
          demand!.controller.abort(new DOMException('No active audio consumers', 'AbortError'));
          if (pinned.get(key) === demand) pinned.delete(key);
        }
      }
    };
    if (key !== undefined) signal.addEventListener('abort', release, { once: true });
    if (key !== undefined && signal.aborted) release();
    try {
      linked.throwIfAborted();
      const expectedLength = range ? range.end - range.start + 1 : file.handle.content.size;
      let result: ReadResult;
      if (key === undefined) result = await input.view.open(file, range, signal);
      else {
        await assertCurrent(file, signal);
        await management;
        linked.throwIfAborted();
        const known = entries.has(key); entries.set(key, file);
        await ensure();
        // A new immutable key only changes its bucket listing, not existing file nodes.
        if (!known) await input.control.call('vfs/forget', { fs: `${remote}:`, file: `${key.slice(0, 2)}/${key}` });
        failures.delete(key);
        linked.throwIfAborted();
        const response = await cacheFetch(`${running!.address}/${key.slice(0, 2)}/${key}`, { signal: linked,
          headers: range ? { Range: `bytes=${range.start}-${range.end}` } : {} });
        if (response.status !== (range ? 206 : 200) || response.headers.get('content-length') !== String(expectedLength)
          || range && response.headers.get('content-range') !== `bytes ${range.start}-${range.end}/${file.handle.content.size}`) {
          await response.body?.cancel(); const failure = failures.get(key); failures.delete(key);
          throw failure ?? new LibraryError('source_failed', 'Cached audio returned an unexpected response');
        }
        try { await assertCurrent(file, signal); } catch (error) { await response.body?.cancel(); throw error; }
        result = { content: file.handle.content, servedRange: range ?? null, body: response.body! };
      }
      return trackRead(result, linked, release);
    } catch (error) { release(); throw demand?.failure ?? error; }
  } };
  return {
    files, prepareQuit: () => { assertIdle(); accepting = false; return () => { if (!closed) accepting = true; }; }, mountConnection: { url: new URL('/dav/', server.url).href, ...credentials },
    inspect: () => serialize(inspect),
    configure: value => serialize(async () => {
      const next = settingsSchema.parse(value); assertIdle(); await stop();
      await persistSettings(next); settings = next; return inspect();
    }),
    clear: () => serialize(async () => {
      assertIdle(); await stop();
      for (const kind of ['vfs', 'vfsMeta']) await rm(join(input.controlDirectory, 'cache', kind, remote), { recursive: true, force: true });
      return inspect();
    }),
    close: () => serialize(async () => { assertIdle(); await stop(); closed = true; await server.stop(true); mounted.close(); })
  };
}
