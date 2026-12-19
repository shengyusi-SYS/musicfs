import type { AudioFiles, AudioTrack, Context, Entry, FileNamingFacts, Page, ReadRange } from './index';
import { faultOf } from './source';

export type MusicRow = {
  files: {
    track: AudioTrack;
    /** Reuse a just-resolved URL for this call only. */
    reader?: () => ReadRange;
    entryId: string;
    name: string;
    naming?: FileNamingFacts;
  }[];
  missingVersions?: number;
  fallbackVersions?: number;
  deduplicatedVersions?: number;
};

export type PreparationPolicy = {
  concurrency?: number;
  coldFiles?: number;
  milliseconds?: number;
};
export const musicStatistics = () => ({ tracks: 0, files: 0, hiddenTracks: 0, missingVersions: 0, fallbackVersions: 0, deduplicatedVersions: 0 });

/** Commit complete occurrences in order. Never publish a partial group of qualities. */
export function musicPage(ctx: Context, audio: AudioFiles, policy: PreparationPolicy = {},
  allowance?: { remaining: () => number; minimum: number }) {
  const started = performance.now();
  const statistics = musicStatistics();
  const items: Entry[] = [];
  const page: Page<Entry> = { items, statistics };
  const remaining = allowance?.remaining ?? (() => ctx.workBudget?.remaining ?? Infinity);
  const width = ctx.workBudget ? 1 : Math.max(1, Math.floor(policy.concurrency ?? 2));
  let cold = 0, cost = 0;
  const seen = new Set<object>();

  async function append(rows: MusicRow[], lazy?: true | { id: string; modifiedAt: string }) {
    if (!rows.length) return true;
    ctx.signal.throwIfAborted();
    const candidates = await audio.lookup(rows.flatMap(row => row.files.map(file => file.track)), {
      ...(lazy ? { lazy } : {}), parallelAssets: rows.length === 1 && width >= 2
    });
    let next = 0;
    const groups = rows.map(row => ({ row, files: row.files.map(file => ({ file, candidate: candidates[next++]! })) }));
    const step = lazy && ctx.fileInfo !== 'required' ? rows.length : width;
    for (let i = 0; i < groups.length; i += step) {
      const chunk = groups.slice(i, i + step);
      const before = remaining();
      const threshold = allowance ? Math.max(allowance.minimum, cost + 2) : cost ? cost + 2 : 24;
      if (statistics.tracks && before < threshold && chunk.some(group => group.files.some(({ candidate }) => !candidate.file))) return false;
      const results = await Promise.allSettled(chunk.map(async group => {
        const entries: Entry[] = [];
        for (const { file, candidate } of group.files) {
          ctx.signal.throwIfAborted();
          if (!candidate.file && !seen.has(candidate)) { seen.add(candidate); cold++; }
          const { info, fileRef } = candidate.file ?? await candidate.prepare(file.reader?.());
          entries.push({ kind: 'file', entryId: file.entryId, name: file.name, fileRef,
            ...(file.naming ? { naming: file.naming } : {}), ...(info ? { info } : { deferredInfo: true }) });
        }
        return entries;
      }));
      // Drain siblings before failure. A rate limit takes priority over retryable I/O faults.
      const failures = results.filter(result => result.status === 'rejected');
      if (failures.length) throw (failures.find(result => faultOf(result.reason)?.kind === 'rate_limited') ?? failures[0]!).reason;
      if (Number.isFinite(before)) cost = Math.max(cost, before - remaining());
      for (const { row } of chunk) {
        statistics.tracks++;
        if (!row.files.length) statistics.hiddenTracks++;
        statistics.files += row.files.length;
        statistics.missingVersions += row.missingVersions ?? 0;
        statistics.fallbackVersions += row.fallbackVersions ?? 0;
        statistics.deduplicatedVersions += row.deduplicatedVersions ?? 0;
      }
      for (const result of results) if (result.status === 'fulfilled') items.push(...result.value);
      if (cold >= (policy.coldFiles ?? 32) || cold && performance.now() - started >= (policy.milliseconds ?? 2000)) return false;
    }
    return true;
  }
  return { append, get cold() { return cold; }, get cost() { return cost; }, get consumed() { return statistics.tracks; },
    result: () => ({ page, consumed: statistics.tracks }) };
}
