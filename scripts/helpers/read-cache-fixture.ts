/** Valid synthetic audio behind the real Library/DAV path. Shared by bounded DAV and VM probes. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ByteRange, SourcePlugin } from '@musicfs/plugin-api';
import { createDav } from '../../src/transport/dav';
import { libraryFixture } from '../../tests/helpers/library-fixture';

export async function createReadCacheFixture() {
  const scratch = await mkdtemp(join(tmpdir(), 'musicfs-read-cache-'));
  const path = join(scratch, 'source.mp3');
  async function makeAudio(title: string) {
    const generator = Bun.spawn(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=120',
      '-c:a', 'libmp3lame', '-b:a', '320k', '-metadata', 'title=' + title, '-y', path], { stdout: 'ignore', stderr: 'pipe' });
    assert.equal(await generator.exited, 0, await new Response(generator.stderr).text());
    return new Uint8Array(await Bun.file(path).arrayBuffer());
  }
  let title = 'Cache fixture title', bytes = await makeAudio(title);
  const digest = () => new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
  const content = { contentId: digest(), size: bytes.length, mediaType: 'audio/mpeg', modifiedAt: '2026-10-21T00:00:00.000Z' };
  const names = ['Track 1.mp3', 'Track 2.mp3', 'Track 3.mp3'];
  const fresh = () => ({ dav: [] as { method: string; range: string | null; status: number }[],
    source: [] as { range: ByteRange; sentBytes: number; consumedBytes: number }[] });
  let stats = fresh();
  const cdn = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch(request) {
    const match = /^bytes=(\d+)-(\d+)$/.exec(request.headers.get('range') ?? ''); assert(match);
    const range = { start: Number(match[1]), end: Number(match[2]) };
    const item = { range, sentBytes: 0, consumedBytes: 0 };
    stats.source.push(item); let offset = range.start;
    return new Response(new ReadableStream<Uint8Array>({ pull(controller) {
      if (offset > range.end) { controller.close(); return; }
      const end = Math.min(range.end + 1, offset + 16 * 1024), data = bytes.slice(offset, end);
      offset = end; item.sentBytes += data.length; controller.enqueue(data);
    } }, { highWaterMark: 0 }), { status: 206, headers: { 'Content-Length': String(range.end - range.start + 1),
      'Content-Range': `bytes ${range.start}-${range.end}/${bytes.length}` } });
  } });
  const reader = async (range: ByteRange, signal: AbortSignal) => {
    const response = await fetch(cdn.url, { signal, headers: { Range: `bytes=${range.start}-${range.end}` } });
    assert.equal(response.status, 206);
    const item = stats.source.findLast(item => item.range.start === range.start && item.range.end === range.end)!;
    const stream = response.body!.getReader();
    return new ReadableStream<Uint8Array>({
      async pull(controller) { const next = await stream.read(); if (next.done) { stream.releaseLock(); controller.close(); }
        else { item.consumedBytes += next.value.length; controller.enqueue(next.value); } },
      async cancel(reason) { await stream.cancel(reason); stream.releaseLock(); }
    }, { highWaterMark: 0 });
  };
  const plugin: SourcePlugin = {
    configuration: { schema: { type: 'object' } }, validateConfig: async (_ctx, value) => ({ ok: true, value }),
    roots: async () => ({ ok: true, value: { items: [{ sourceId: 'root', name: 'Music', directoryRef: 'root' }] } }),
    list: async () => ({ ok: true, value: { items: names.map(name => ({ kind: 'file' as const, entryId: name, name, fileRef: name, info: content })) } }),
    stat: async () => ({ ok: true, value: content }),
    open: async (ctx, _file, request) => ({ ok: true, value: { content, servedRange: request.range ?? null,
      body: await reader(request.range ?? { start: 0, end: content.size - 1 }, ctx.signal) } })
  };
  const f = await libraryFixture(plugin); const dav = createDav(f.library.files, { username: 'reader', password: 'fixture' });
  await f.library.refresh(f.id, undefined, new AbortController().signal); await f.library.refresh(f.id, 'root', new AbortController().signal);
  const snapshot = () => structuredClone({ ...stats, sourceSize: bytes.length, finalSize: content.size, libraryPath: '实例 & #/Music',
    selected: names[0], title, names });
  const reset = () => { stats = fresh(); };
  const expected = async () => {
    return { bytes: bytes.length, sha256: digest(),
      samples: [0, bytes.length - 128].map(offset => ({ offset, base64: Buffer.from(bytes.slice(offset, offset + 64)).toString('base64') })) };
  };
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/__probe/state') return Response.json(snapshot());
    if (url.pathname === '/__probe/reset' && request.method === 'POST') { reset(); return Response.json({ reset: true }); }
    if (url.pathname === '/__probe/expected') return Response.json(await expected());
    const current = stats; const response = await dav.fetch(request);
    current.dav.push({ method: request.method, range: request.headers.get('range'), status: response.status }); return response;
  } });
  return { server, files: f.library.files, url: new URL('/dav/' + ['实例 & #', 'Music', 'Track 1.mp3'].map(encodeURIComponent).join('/'), server.url).href, content,
    snapshot, reset, expected, async reviseTitle(value: string) {
      bytes = await makeAudio(value); assert.equal(bytes.length, content.size);
      title = value; content.contentId = digest();
      await f.library.refresh(f.id, 'root', new AbortController().signal);
    }, async close() { await server.stop(true); await cdn.stop(true); f.close(); await rm(scratch, { recursive: true, force: true }); } };
}
