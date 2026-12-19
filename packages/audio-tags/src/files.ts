import type { AudioAdapter, AudioCandidate, AudioFiles, AudioTrack, Context, FileInfo, Json, PreparedFile, ReadRange } from '@musicfs/plugin-api';
import { metadataExpiry } from '@musicfs/plugin-api/music';
import { createAssets } from './assets';
import { createPlans, deferredRef, hash, planKey, readyKey, readyWrites, reservationKey, reserveBytes, seedKey, writeBatch,
  type Ready, type SavedReservation } from './plans';
import { openStoredPlan } from './storage';
import { AudioReservationError, AudioTagError } from './types';

type Generation = { id: string; modifiedAt: string };
type Reference = { version: 2; source: Json; planKey: string; readyKey?: string }
  | { version: 3; source: Json; descriptorKey: string }
  | { version: 4; source: Json; descriptorKey: string; generation: string; modifiedAt: string };

function decode(file: string): Reference | undefined {
  let ref: Reference;
  try { ref = JSON.parse(file); } catch { return; }
  // A source may also version its raw references. Recognize only the host's key namespace.
  if (!ref || ![2, 3, 4].includes(ref.version) || !('source' in ref)) return;
  const key = ref.version === 2 ? ref.planKey : ref.descriptorKey;
  if (typeof key !== 'string' || !key.startsWith(ref.version === 2 ? 'tag-plan:' : 'tag-seed:')) return;
  if (ref.version === 2 ? ref.readyKey === undefined || /^ready:[a-f0-9]{64}$/.test(ref.readyKey)
    : /^tag-seed:[a-f0-9]{64}$/.test(ref.descriptorKey)
      && (ref.version === 3 || typeof ref.generation === 'string' && !!ref.generation && typeof ref.modifiedAt === 'string' && !!ref.modifiedAt)) return ref;
  throw new AudioTagError('not_found', '无效的音乐文件引用。');
}

function reservedInfo(source: FileInfo, ref: Extract<Reference, { version: 4 }>): FileInfo {
  return { ...source, size: source.size + reserveBytes,
    contentId: 'musicfs-reserved-v1:' + ref.generation + ':' + ref.descriptorKey.slice('tag-seed:'.length), modifiedAt: ref.modifiedAt };
}

export function createAudioFiles(ctx: Context, adapter: AudioAdapter): AudioFiles {
  if (!ctx.cache) throw new AudioTagError('not_supported', '当前宿主不支持音乐资料缓存和标签处理。');
  const cache = ctx.cache;
  const plans = createPlans(ctx, cache);
  const assets = createAssets(ctx, cache);
  const pending = new Map<string, Promise<PreparedFile>>();
  const readMany = (keys: string[]) => cache.getMany ? cache.getMany(keys) : Promise.all(keys.map(key => cache.get(key)));
  function describe(source: Json) {
    if (!adapter.describe) throw new AudioTagError('not_supported', '按需文件需要来源提供音频格式和大小。');
    return adapter.describe(source);
  }
  function fromSeed(source: Json, facts: Json | undefined): AudioTrack {
    if (facts === undefined) throw new AudioTagError('temporary', '歌曲资料已丢失，请刷新目录。');
    return { source, ...describe(source), facts };
  }
  function prepare(id: string, track: AudioTrack, parallel: boolean, reader?: ReadRange, deferred = false) {
    const running = pending.get(id);
    if (running) return running;
    const result = assets(scope => adapter.tags(track.facts, scope), parallel).then(material =>
      plans.exact(id, track, reader ?? adapter.read(track.source, track.sourceInfo), material, { deferred, reserved: !!adapter.describe && !deferred }));
    pending.set(id, result);
    return result;
  }

  const lookup: AudioFiles['lookup'] = async (tracks, options = {}) => {
    if (!tracks.length) return [];
    const lazy = ctx.fileInfo !== 'required' && options.lazy;
    const canReserve = options.lazy && options.lazy !== true && cache.putIfAbsent;
    const reserve = lazy && lazy !== true && canReserve ? lazy : undefined;
    const ids = await Promise.all(tracks.map(track => hash([track.format, track.source, track.sourceInfo, track.facts])));
    const keys = ids.map(readyKey);
    if (reserve) keys.push(...ids.map(reservationKey));
    const values = await readMany(keys);
    const writes = new Map<string, { value: Json; expiresAt?: number }>();
    const expiresAt = metadataExpiry(ctx.config);
    const unique = new Map<string, AudioCandidate>();
    function candidateFor(track: AudioTrack, i: number): AudioCandidate {
      const id = ids[i]!;
      const ready = values[i] as Ready | undefined;
      const hit = ready && (!ctx.metadataRefresh || ready.metadataRefreshId === ctx.metadataRefresh)
        ? { fileRef: ready.fileRef, info: ready.info } : undefined;
      const deferred = !!options.lazy && (!canReserve || track.format === 'ape');
      const resolve = (reader?: ReadRange) => hit ? Promise.resolve(hit) : prepare(id, track, !!options.parallelAssets, reader, deferred);
      if (hit) return { file: hit, prepare: resolve };
      if (!lazy) return { prepare: resolve };
      if (!adapter.describe) throw new AudioTagError('not_supported', '按需文件需要来源提供音频格式和大小。');
      const descriptorKey = seedKey(id);
      const prior = values[ids.length + i] as Generation | undefined;
      if (!prior) writes.set(descriptorKey, { value: track.facts });
      if (!reserve || track.format === 'ape')
        return { file: { fileRef: deferredRef(id, track.source) }, prepare: resolve };
      const generation = prior ?? reserve;
      if (!prior) writes.set(reservationKey(id), { value: generation, ...(expiresAt === null ? {} : { expiresAt }) });
      const ref = { version: 4 as const, source: track.source, descriptorKey, generation: generation.id, modifiedAt: generation.modifiedAt };
      return { file: { fileRef: JSON.stringify(ref), info: reservedInfo(track.sourceInfo, ref) }, prepare: resolve };
    }
    const candidates = tracks.map((track, i) => {
      const id = ids[i]!;
      const cached = unique.get(id);
      if (cached) return cached;
      const candidate = candidateFor(track, i);
      unique.set(id, candidate);
      return candidate;
    });
    await writeBatch(cache, [...writes].map(([key, data]) => ({ key, ...data })));
    return candidates;
  };

  async function reserved(ref: Extract<Reference, { version: 4 }>, file: string, content: FileInfo, reader: ReadRange) {
    const key = 'reserved-plan:' + content.contentId;
    const existing = await cache.get(key) as unknown as SavedReservation | undefined;
    if (existing) return existing.plan;
    const id = ref.descriptorKey.slice('tag-seed:'.length);
    const [ready, facts] = await readMany([readyKey(id), ref.descriptorKey]);
    const overflow = () => new AudioTagError('content_changed', '歌曲资料超过预留空间，请刷新目录后重新打开。');
    if ((ready as Ready | undefined)?.reservationOverflow) throw overflow();
    const track = fromSeed(ref.source, facts);
    const material = await assets(scope => adapter.tags(track.facts, scope), true);
    // An older listing can still be opened. Only the active reservation may publish a new ready index.
    const current = async () => (await cache.get(reservationKey(id)) as Generation | undefined)?.id === ref.generation;
    let winner: SavedReservation;
    try {
      winner = await plans.freeze(key, track, reader, material, content);
    } catch (error) {
      if (!(error instanceof AudioReservationError)) throw error;
      // An advertised length is immutable. Publish an exact replacement for the next listing.
      if (await current()) await plans.exact(id, track, reader, material, { reserved: true, overflow: true });
      throw overflow();
    }
    if (await current())
      await writeBatch(cache, readyWrites(id, { fileRef: file, info: content }, winner.expiresAt, undefined, true));
    return winner.plan;
  }

  return {
    lookup,
    async stat(file) {
      const ref = decode(file);
      if (!ref) return;
      if (ref.version === 2) return (await plans.get(ref.planKey, ref.readyKey)).content;
      if (ref.version === 4) return reservedInfo(describe(ref.source).sourceInfo, ref);
      const id = ref.descriptorKey.slice('tag-seed:'.length);
      const ready = await cache.get(readyKey(id)) as Ready | undefined;
      return ready?.info ?? (await prepare(id, fromSeed(ref.source, await cache.get(ref.descriptorKey)), true, undefined, true)).info;
    },
    async open(file, request) {
      const ref = decode(file);
      if (!ref) return;
      const changed = () => new AudioTagError('content_changed', '文件版本已变化，请刷新目录后重新打开。');
      if (ref.version === 4) {
        const source = describe(ref.source).sourceInfo;
        const content = reservedInfo(source, ref);
        if (content.contentId !== request.expectedContentId) throw changed();
        const reader = adapter.read(ref.source, source);
        const saved = await reserved(ref, file, content, reader);
        if (saved.source.contentId !== source.contentId) throw changed();
        return openStoredPlan(cache, saved, reader, request.range, ctx.signal);
      }
      // A HEAD-selected plan stays readable after a refresh updates the ready index.
      const saved = ref.version === 2 ? await plans.get(ref.planKey, ref.readyKey) : await plans.get(planKey(request.expectedContentId));
      if (saved.content.contentId !== request.expectedContentId || adapter.describe && describe(ref.source).sourceInfo.contentId !== saved.source.contentId)
        throw changed();
      return openStoredPlan(cache, saved, adapter.read(ref.source, saved.source), request.range, ctx.signal);
    }
  };
}
