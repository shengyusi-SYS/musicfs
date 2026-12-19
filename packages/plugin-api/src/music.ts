import type { AudioAdapter, AudioFiles, Context, Json, JsonObject } from './index';
import { defaultMetadataDays } from './settings';
import { SourceFailure } from './source';

export { musicSettings, defaultMetadataDays } from './settings';
export type { AudioPolicy, QualityLookup, QualitySelection } from './qualities';
export { musicPage, musicStatistics, type MusicRow, type PreparationPolicy } from './page';

export function audioFiles(ctx: Context, adapter: AudioAdapter): AudioFiles {
  if (!ctx.audio || !ctx.cache) throw new SourceFailure({ kind: 'not_supported', message: '当前宿主不支持音乐资料缓存和标签处理。' });
  return ctx.audio(ctx, adapter);
}

const record = (value: Json): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value);

export function metadataExpiry(config: Json, now = Date.now(), maximumDays?: number): number | null {
  const days = record(config) ? config.metadataCacheDays ?? defaultMetadataDays : defaultMetadataDays;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 0)
    throw new SourceFailure({ kind: 'invalid_config', message: '音乐资料缓存天数必须是非负整数，0 表示长期保留。' });
  const limit = Math.min(days || Infinity, maximumDays ?? Infinity);
  return limit === Infinity ? null : now + limit * 86_400_000;
}

export const positive = (value: unknown) => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : undefined;
export function trackNaming(input: { title: string; artists: string[]; album?: unknown; albumArtists?: string[];
  track?: unknown; disc?: unknown; index: number; id: string; variant: string; quality: string }) {
  const { title, artists, album, albumArtists, index, id, variant, quality } = input;
  const track = positive(input.track), disc = positive(input.disc);
  return { identity: JSON.stringify([id, variant]), fields: { title, artist: artists, index, id, quality,
    ...(typeof album === 'string' && album ? { album } : {}), ...(albumArtists?.length ? { albumArtist: albumArtists } : {}),
    ...(track ? { track } : {}), ...(disc ? { disc } : {}) } };
}

/** Omit missing source fields so existing tag values survive partial metadata. */
export function basicTags(fields: { title?: string | undefined; artists?: string[]; album?: string | undefined;
  albumArtists?: string[]; date?: string | undefined; track?: unknown; total?: unknown; disc?: unknown }) {
  const { title, artists, album, albumArtists, date } = fields;
  const track = positive(fields.track), total = positive(fields.total), disc = positive(fields.disc);
  return { ...(title ? { title } : {}), ...(artists?.length ? { artists } : {}), ...(album ? { album } : {}),
    ...(albumArtists?.length ? { albumArtists } : {}), ...(date ? { date } : {}),
    ...(track ? { track: { number: track, ...(total ? { total } : {}) } } : {}), ...(disc ? { disc: { number: disc } } : {}) };
}
