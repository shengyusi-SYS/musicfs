/** Real native-cache lifecycle check using four local bytes; no platform or mount driver. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createDesktopReadCache } from '../../src/hosts/desktop/read-cache';
import { createRcloneControl } from '../../src/hosts/desktop/rclone-control';
import { LibraryError, type FileDescription } from '../../src/core/library';

const file: FileDescription = { kind: 'file', path: '/song.mp3', name: 'song.mp3', etag: 'song', modifiedAt: '2026-01-01T00:00:00Z',
  handle: { stamp: { id: 'source', epoch: 1, pluginId: 'fixture', pluginRevision: '1', pluginGeneration: 1 }, fileRef: 'song',
    content: { contentId: 'one', size: 4, mediaType: 'audio/mpeg' } } };
const reports: unknown[] = [];
for (const mode of ['failure', 'cancel', 'merge', 'cancel-one-reader'] as const) {
  const directory = await mkdtemp(join(tmpdir(), 'musicfs-read-lifecycle-'));
  const controlDirectory = join(directory, 'control');
  const control = createRcloneControl({ directory: controlDirectory, binary: process.env.MUSICFS_RCLONE ?? resolve('dist/tools/rclone-v1.75.2-linux-amd64/rclone') });
  let opens = 0, aborted = 0, fail = mode === 'failure' || mode === 'cancel';
  let began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const unused = async (): Promise<never> => { throw new Error('Unexpected metadata call'); };
  const cache = await createDesktopReadCache({ directory, controlDirectory, control, current: () => true,
    view: { stat: unused, list: unused, statMany: unused, async open(value, range, signal) {
      opens++; began(); signal.addEventListener('abort', () => aborted++, { once: true });
      await Bun.sleep(150); signal.throwIfAborted();
      if (fail) throw new LibraryError('source_failed', 'Local fixture failure');
      return { content: value.handle.content, servedRange: range ?? null, body: new Blob([new Uint8Array([1, 2, 3, 4])]).stream() };
    } } });
  const consume = async (signal: AbortSignal) => {
    try { const value = await cache.files.open(file, undefined, signal); return [...new Uint8Array(await new Response(value.body).arrayBuffer())]; }
    catch (error) { return error; }
  };
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(new Error('Probe deadline')), 6000);
  try {
    const before = performance.now();
    const first = consume(controller.signal);
    if (mode === 'cancel') {
      await started; controller.abort(); await first; await Bun.sleep(400);
      assert.equal(opens, 1); assert.equal(aborted, 1);
    } else if (mode === 'failure') {
      assert(await first instanceof LibraryError); assert.equal(opens, 1);
      fail = false;
      assert.deepEqual(await consume(controller.signal), [1, 2, 3, 4]); assert.equal(opens, 2);
    } else {
      const peer = consume(new AbortController().signal);
      if (mode === 'cancel-one-reader') { await started; controller.abort(); }
      const [one, two] = await Promise.all([first, peer]);
      if (mode === 'merge') assert.deepEqual(one, [1, 2, 3, 4]);
      else assert(one instanceof Error);
      assert.deepEqual(two, [1, 2, 3, 4]); assert.equal(opens, 1);
    }
    reports.push({ mode, opens, signalsAborted: aborted, elapsedMs: Math.round(performance.now() - before) });
  } finally {
    clearTimeout(deadline); controller.abort();
    // Origin cleanup may settle one turn after the public request.
    await Bun.sleep(180);
    try { await cache.close(); } finally { await control.close(); await rm(directory, { recursive: true, force: true }); }
  }
}
console.log(JSON.stringify({ success: true, scope: 'actual rclone + shared cache + synthetic bytes', reports }));
