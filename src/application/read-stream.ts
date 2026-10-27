import type { ReadResult } from '@musicfs/plugin-api';
import { LibraryError } from '../core/library';

/** Keep ownership through EOF, failure or cancellation, without eager pulls. */
export function trackRead(result: ReadResult, signal: AbortSignal, finish: (error?: unknown) => void): ReadResult {
  const reader = result.body.getReader();
  const expected = result.servedRange ? result.servedRange.end - result.servedRange.start + 1 : result.content.size;
  let received = 0, settled = false;
  const done = (error?: unknown) => {
    if (settled) return;
    settled = true; signal.removeEventListener('abort', abort); finish(error);
  };
  const abort = () => { void reader.cancel(signal.reason).catch(() => {}).finally(() => done()); };
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        signal.throwIfAborted();
        const next = await reader.read();
        signal.throwIfAborted();
        if (next.done) {
          if (received !== expected) throw new LibraryError('invalid_source', 'Audio ended before its declared length');
          done(); controller.close(); return;
        }
        received += next.value.length;
        if (received > expected) throw new LibraryError('invalid_source', 'Audio exceeded its declared length');
        controller.enqueue(next.value);
      } catch (error) {
        await reader.cancel(error).catch(() => {}); done(signal.aborted ? undefined : error); controller.error(error);
      }
    },
    async cancel(reason) { try { await reader.cancel(reason); } finally { done(); } }
  }, { highWaterMark: 0 });
  return { ...result, body };
}
