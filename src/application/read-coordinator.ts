import PQueue from 'p-queue';
import { LRUCache } from 'lru-cache';
import type { ReadResult } from '@musicfs/plugin-api';
import { LibraryError, type FileDescription, type FileView } from '../core/library';
import { SourceError } from '../core/sources';
import { trackRead } from './read-stream';

const temporary = (seconds = 1, message = 'Audio read is waiting for source capacity') => new LibraryError('source_failed', message,
  { kind: 'temporary', message, retryAfterSeconds: seconds });
const identity = (file: FileDescription) => JSON.stringify([file.handle.stamp, file.handle.fileRef, file.handle.content.contentId, file.handle.content.size, file.handle.content.mediaType]);

/** Host-local admission; queue slots belong to streams, not just response headers. */
export function createReadCoordinator(view: FileView, options: { concurrency?: number; maxQueued?: number; openTimeoutMs?: number; queueTimeoutMs?: number; now?: () => number } = {}) {
  const queues = new Map<string, PQueue>();
  const failures = new LRUCache<string, { error: unknown; until: number }>({ max: 1024 });
  const now = options.now ?? Date.now;
  let active = 0;
  const sourceKey = (file: FileDescription) => JSON.stringify(file.handle.stamp);
  function check(file: FileDescription) {
    for (const key of [sourceKey(file), identity(file)]) {
      const value = failures.get(key);
      if (value && value.until > now()) {
        if (value.error instanceof LibraryError && value.error.sourceFault) throw new LibraryError(value.error.code, value.error.message,
          { ...value.error.sourceFault, retryAfterSeconds: Math.ceil((value.until - now()) / 1000) });
        throw value.error;
      }
      if (value) failures.delete(key);
    }
  }
  function failed(file: FileDescription, error: unknown) {
    if (error instanceof LibraryError && !['source_failed', 'invalid_source'].includes(error.code)) return;
    if (error instanceof SourceError && !['plugin_failure', 'stale_call'].includes(error.code)) return;
    const fault = error instanceof LibraryError ? error.sourceFault : undefined;
    if (fault && !['temporary', 'rate_limited'].includes(fault.kind)) return;
    const delay = Math.max(1, fault?.retryAfterSeconds ?? 2);
    failures.set(fault?.kind === 'rate_limited' ? sourceKey(file) : identity(file), { error, until: now() + delay * 1000 });
  }
  const files: FileView = { ...view, async open(file, range, signal) {
    signal.throwIfAborted(); check(file);
    const key = file.handle.stamp.id;
    let queue = queues.get(key);
    if (!queue) { queue = new PQueue({ concurrency: options.concurrency ?? 4 }); queues.set(key, queue); }
    if (queue.size >= (options.maxQueued ?? 64)) throw temporary();
    const scheduled = queue;
    const queued = new AbortController();
    const cancelQueued = () => queued.abort(signal.reason);
    signal.addEventListener('abort', cancelQueued, { once: true });
    if (signal.aborted) cancelQueued();
    const queueTimer = setTimeout(() => queued.abort(temporary()), options.queueTimeoutMs ?? 15_000);
    let ready!: (result: ReadResult) => void, reject!: (error: unknown) => void;
    const result = new Promise<ReadResult>((resolve, fail) => { ready = resolve; reject = fail; });
    // Only queued work uses PQueue's cancellation race. Running work keeps its
    // slot until the actual open/stream has released its resources.
    void scheduled.add(async () => {
      clearTimeout(queueTimer); signal.removeEventListener('abort', cancelQueued);
      signal.throwIfAborted(); check(file); active++;
      const controller = new AbortController();
      const linked = AbortSignal.any([signal, controller.signal]);
      const timer = setTimeout(() => controller.abort(new DOMException('Audio open deadline exceeded', 'TimeoutError')), options.openTimeoutMs ?? 30_000);
      let end!: () => void;
      const ended = new Promise<void>(resolve => { end = resolve; });
      try {
        const value = await view.open(file, range, linked); clearTimeout(timer);
        if (linked.aborted) { await value.body.cancel(linked.reason).catch(() => {}); linked.throwIfAborted(); }
        ready(trackRead(value, linked, error => { if (error !== undefined) failed(file, error); end(); }));
        await ended;
      } catch (error) {
        const failure = controller.signal.aborted && !signal.aborted ? temporary(2, 'Audio source did not open before its deadline') : error;
        if (!signal.aborted) failed(file, failure);
        reject(failure);
      } finally { clearTimeout(timer); active--; }
    }, { signal: queued.signal }).catch(reject).finally(() => {
      clearTimeout(queueTimer); signal.removeEventListener('abort', cancelQueued);
      if (scheduled.pending === 0 && scheduled.size === 0 && queues.get(key) === scheduled) queues.delete(key);
    });
    return result;
  } };
  return { files, get active() { return active; } };
}
