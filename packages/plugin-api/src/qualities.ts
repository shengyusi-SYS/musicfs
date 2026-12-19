import { SourceFailure } from './source';

export type AudioPolicy<Q extends string> = {
  mode: 'single' | 'multiple';
  qualities: Q[];
  missingQuality: 'hide' | 'fallback';
};

export type QualitySelection<V> = {
  variants: V[];
  missingVersions: number;
  fallbackVersions: number;
  deduplicatedVersions: number;
};

export type QualityLookup<T, Q extends string, V> = {
  key(track: T): string;
  /** One result per request, in order. Only a confirmed unavailable version is null. */
  locate(requests: { track: T; quality: Q }[]): Promise<(V | null)[]>;
  qualityOf(value: V): Q;
  identityOf(value: V): string;
};

/** Resolve all requested qualities in rounds. Each recording/quality pair is looked up at most once. */
export async function selectQualities<T, Q extends string, V>(tracks: T[], targets: Q[],
  lower: (quality: Q) => readonly Q[], allowFallback: boolean, lookup: QualityLookup<T, Q, V>) {
  const unique = new Map(tracks.map(track => [lookup.key(track), track]));
  const chains = targets.map(target => [target, ...(allowFallback ? lower(target) : [])]);
  const groups = [...unique].map(([key, track]) => ({
    key, track, cache: new Map<Q, V | null>(), selected: new Map<Q, V>()
  }));
  for (let step = 0; chains.some(chain => step < chain.length); step++) {
    const pending = [];
    for (const group of groups) {
      for (const chain of chains) {
        const quality = chain[step];
        if (quality === undefined || group.selected.has(chain[0]!) || group.cache.has(quality)) continue;
        group.cache.set(quality, null);
        pending.push({ group, quality });
      }
    }
    if (pending.length) {
      const found = await lookup.locate(pending.map(({ group, quality }) => ({ track: group.track, quality })));
      if (found.length !== pending.length) throw new SourceFailure({ kind: 'temporary', message: '音质查询结果不完整。' });
      pending.forEach(({ group, quality }, i) => group.cache.set(quality, found[i]!));
    }
    for (const group of groups) for (const chain of chains) {
      const target = chain[0]!, quality = chain[step];
      if (quality === undefined || group.selected.has(target)) continue;
      const actual = group.cache.get(quality);
      if (actual != null && chain.includes(lookup.qualityOf(actual))) group.selected.set(target, actual);
    }
  }
  const result = new Map<string, QualitySelection<V>>();
  for (const { key, selected } of groups) {
    const variants = new Map<string, V>();
    let fallbackVersions = 0;
    for (const target of targets) {
      const value = selected.get(target);
      if (value == null) continue;
      if (lookup.qualityOf(value) !== target) fallbackVersions++;
      const id = lookup.identityOf(value);
      if (!variants.has(id)) variants.set(id, value);
    }
    result.set(key, { variants: [...variants.values()], missingVersions: targets.length - selected.size,
      fallbackVersions, deduplicatedVersions: selected.size - variants.size });
  }
  return result;
}
