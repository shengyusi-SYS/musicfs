import { Buffer } from 'node:buffer';
import type { AudioAssets, AudioTags, Context, Json, PluginCache } from '@musicfs/plugin-api';
import { metadataExpiry } from '@musicfs/plugin-api/music';
import { faultOf, rateLimited, SourceFailure } from '@musicfs/plugin-api/source';

type Asset = { value: Json; expiresAt: number | null; refreshId?: string };

async function fetchCover(ctx: Context, url: string) {
  const response = await ctx.fetch(url, { signal: ctx.signal });
  const declared = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const mimeType = declared === 'image/jpg' ? 'image/jpeg' : declared;
  if (response.ok && (mimeType === 'image/jpeg' || mimeType === 'image/png'))
    return { mimeType, base64: Buffer.from(await response.arrayBuffer()).toString('base64') };

  await response.body?.cancel();
  if (response.status === 404) return null;
  if (response.status === 429) rateLimited('封面请求过于频繁，请稍后重试。', response);
  throw new SourceFailure(response.ok ? { kind: 'not_supported', message: '封面格式需要为 JPEG 或 PNG。' }
    : { kind: 'temporary', message: '暂时无法读取专辑封面。' });
}

/** The promise map belongs to a single source call. Each recording tracks only its own dependencies. */
export function createAssets(ctx: Context, cache: PluginCache) {
  const reads = new Map<string, Promise<Asset>>();
  const current = (asset: Asset) => (asset.expiresAt === null || asset.expiresAt > Date.now())
    && (!ctx.metadataRefresh || asset.refreshId === ctx.metadataRefresh);
  async function loadAsset(key: string, load: () => Promise<Json>): Promise<Asset> {
    const previous = await cache.get(key) as Asset | undefined;
    if (previous && current(previous)) return previous;
    const value = await load();
    ctx.signal.throwIfAborted();
    const missing = value === null || typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length;
    const expiresAt = metadataExpiry(ctx.config, Date.now(), missing ? 30 : undefined);
    const asset = { value, expiresAt, ...(ctx.metadataRefresh ? { refreshId: ctx.metadataRefresh } : {}) };
    await cache.put(key, asset, expiresAt === null ? undefined : { expiresAt });
    return asset;
  }
  async function cached(key: string, load: () => Promise<Json>) {
    const pending = reads.get(key);
    if (pending) {
      const asset = await pending;
      if (current(asset)) return asset;
      if (reads.get(key) !== pending) return reads.get(key)!;
    }
    const result = loadAsset(key, load);
    reads.set(key, result);
    try { return await result; } catch (error) { reads.delete(key); throw error; }
  }

  return async (collect: (assets: AudioAssets) => Promise<AudioTags>, parallel: boolean) => {
    let expiresAt = metadataExpiry(ctx.config);
    const get: AudioAssets['get'] = async <T extends Json>(key: string, load: () => Promise<T>) => {
      const asset = await cached('metadata:' + key, load);
      if (asset.expiresAt !== null) expiresAt = Math.min(expiresAt ?? Infinity, asset.expiresAt);
      return asset.value as T;
    };
    const artworkAndLyrics: AudioAssets['artworkAndLyrics'] = async ({ cover, lyrics }) => {
      const readLyrics = async () => lyrics ? get('lyrics:' + lyrics.key, lyrics.load) : undefined;
      const readCover = async () => {
        const image = cover && await get('cover:' + cover.key, () => fetchCover(ctx, cover.url));
        if (image) return { mimeType: image.mimeType, data: new Uint8Array(Buffer.from(image.base64, 'base64')) };
      };
      const resolve = async () => {
        if (!parallel || ctx.workBudget) return [await readLyrics(), await readCover()] as const;
        // Drain both reads on failure. Keep rate limiting visible to the refresh scheduler.
        const [text, picture] = await Promise.allSettled([readLyrics(), readCover()]);
        if (picture.status === 'rejected' && faultOf(picture.reason)?.kind === 'rate_limited') throw picture.reason;
        if (text.status === 'rejected') throw text.reason;
        if (picture.status === 'rejected') throw picture.reason;
        return [text.value, picture.value] as const;
      };
      const [text, picture] = await resolve();
      return { ...(text && Object.keys(text).length ? { lyrics: text } : {}), ...(picture ? { cover: picture } : {}) };
    };
    const tags = await collect({ get, artworkAndLyrics });
    return { tags, expiresAt };
  };
}
