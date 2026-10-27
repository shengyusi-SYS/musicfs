import { expect, test } from 'bun:test';
import { createReadCoordinator } from '../src/application/read-coordinator';
import { LibraryError, type FileDescription, type FileView } from '../src/core/library';
const file: FileDescription = { kind: 'file', path: '/song', name: 'song', modifiedAt: '2026-01-01T00:00:00Z', etag: 'one',
  handle: { stamp: { id: 'source', epoch: 1, pluginId: 'fixture', pluginRevision: '1', pluginGeneration: 1 }, fileRef: 'song',
    content: { contentId: 'one', size: 1, mediaType: 'audio/mpeg' } } };
const signal = () => new AbortController().signal;
const unused = async (): Promise<never> => { throw new Error('Unused metadata'); };
function view(open: FileView['open']): FileView { return { open, stat: unused, statMany: unused, list: unused }; }
const bytes = (f: FileDescription) => ({ content: f.handle.content, servedRange: null, body: new Blob([new Uint8Array([1])]).stream() });

test('read admission holds a slot until the stream ends and skips cancelled queued reads', async () => {
  let calls = 0;
  const reads = createReadCoordinator(view(async f => { calls++; return bytes(f); }), { concurrency: 1 });
  const first = await reads.files.open(file, undefined, signal());
  expect(reads.active).toBe(1);
  const queued = new AbortController();
  const cancelled = reads.files.open(file, undefined, queued.signal).catch(error => error.name);
  const next = reads.files.open(file, undefined, signal());
  queued.abort();
  expect(await cancelled).toBe('AbortError'); expect(calls).toBe(1);
  await first.body.cancel();
  const second = await next; expect(calls).toBe(2);
  expect(new Uint8Array(await new Response(second.body).arrayBuffer())).toEqual(new Uint8Array([1]));
  await Bun.sleep(0); expect(reads.active).toBe(0);
});

test('rate-limit cooling covers one source generation, while temporary failures only cool the failed file', async () => {
  let clock = 0, calls = 0, fault: 'temporary' | 'rate_limited' = 'temporary';
  const reads = createReadCoordinator(view(async () => { calls++; throw new LibraryError('source_failed', 'fixture',
    { kind: fault, message: 'fixture', retryAfterSeconds: 3 }); }), { now: () => clock });
  const other = structuredClone(file); other.handle.fileRef = 'other'; other.handle.content.contentId = 'other';
  await expect(reads.files.open(file, undefined, signal())).rejects.toBeInstanceOf(LibraryError);
  await expect(reads.files.open(file, undefined, signal())).rejects.toBeInstanceOf(LibraryError); expect(calls).toBe(1);
  await expect(reads.files.open(other, undefined, signal())).rejects.toBeInstanceOf(LibraryError); expect(calls).toBe(2);
  clock = 4000; fault = 'rate_limited';
  await expect(reads.files.open(file, undefined, signal())).rejects.toBeInstanceOf(LibraryError);
  await expect(reads.files.open(other, undefined, signal())).rejects.toBeInstanceOf(LibraryError); expect(calls).toBe(3);
  const fresh = structuredClone(other); fresh.handle.stamp.epoch++;
  await expect(reads.files.open(fresh, undefined, signal())).rejects.toBeInstanceOf(LibraryError); expect(calls).toBe(4);
});

test('cancelled opening retains its slot until source cleanup actually finishes', async () => {
  let calls = 0, finish!: () => void, began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const stopped = new Promise<void>(resolve => { finish = resolve; });
  const reads = createReadCoordinator(view(async (f, _range, sig) => {
    calls++; if (calls === 1) { began(); await stopped; sig.throwIfAborted(); } return bytes(f);
  }), { concurrency: 1 });
  const controller = new AbortController();
  const first = reads.files.open(file, undefined, controller.signal).catch(error => error.name);
  await started; controller.abort();
  const next = reads.files.open(file, undefined, signal());
  await Bun.sleep(0); expect(calls).toBe(1); expect(reads.active).toBe(1);
  finish(); expect(await first).toBe('AbortError');
  const result = await next; expect(calls).toBe(2); await result.body.cancel();
});

test('admission has a deadline without imposing a whole-song transfer timeout', async () => {
  let calls = 0;
  const reads = createReadCoordinator(view(async f => { calls++; return bytes(f); }), { concurrency: 1, queueTimeoutMs: 10 });
  const first = await reads.files.open(file, undefined, signal());
  await expect(reads.files.open(file, undefined, signal())).rejects.toMatchObject({ sourceFault: { kind: 'temporary', retryAfterSeconds: 1 } });
  expect(calls).toBe(1); expect(reads.active).toBe(1);
  expect(new Uint8Array(await new Response(first.body).arrayBuffer())).toEqual(new Uint8Array([1]));
});
