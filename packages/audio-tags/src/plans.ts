import { Buffer } from 'node:buffer';
import type { AudioTags, AudioTrack, Context, FileInfo, Json, PluginCache, PreparedFile, ReadRange } from '@musicfs/plugin-api';
import { packPlan, type StoredPlan } from './storage';
import { AudioTagError, type TaggedPlan } from './types';

type Write = { key: string; value: Json; expiresAt?: number };
export type Ready = PreparedFile & { metadataRefreshId?: string; reservationOverflow?: true };
export type Material = { tags: AudioTags; expiresAt: number | null };
export type SavedReservation = { plan: StoredPlan; expiresAt: number | null };
type Index = { planKey: string; info: FileInfo };

const digest = async (input: Uint8Array<ArrayBuffer>) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', input)).toString('hex');
export const hash = (value: unknown) => digest(Buffer.from(JSON.stringify(value)));
const pictureOf = async (tags: AudioTags) => tags.cover
  ? { data: tags.cover.data, digest: await digest(new Uint8Array(tags.cover.data)) } : undefined;
export const reserveBytes = 1_048_576;
export const readyKey = (id: string) => 'ready:' + id;
export const seedKey = (id: string) => 'tag-seed:' + id;
export const deferredRef = (id: string, source: Json) => JSON.stringify({ version: 3, source, descriptorKey: seedKey(id) });
export const reservationKey = (id: string) => 'reservation:' + id;
export const planKey = (contentId: string) => 'tag-plan:' + contentId;

export async function writeBatch(cache: PluginCache, items: Write[]) {
  if (!items.length) return;
  if (cache.putMany) return cache.putMany(items);
  for (const item of items) await cache.put(item.key, item.value, item.expiresAt === undefined ? undefined : { expiresAt: item.expiresAt });
}

export function readyWrites(id: string, file: Ready, expiresAt: number | null, refresh?: string, reserved = false): Write[] {
  const writes: Write[] = [{ key: readyKey(id), value: { ...file, ...(refresh ? { metadataRefreshId: refresh } : {}) },
    ...(expiresAt === null ? {} : { expiresAt }) }];
  if (reserved) writes.push({ key: reservationKey(id), value: null, expiresAt: Date.now() });
  return writes;
}

/** Immutable plans own bytes. Only the small ready index expires with the underlying metadata. */
export function createPlans(ctx: Context, cache: PluginCache) {
  const savedPictures = new Set<string>();
  async function get(key: string, ready?: string) {
    const plan = await cache.get(key) as unknown as StoredPlan | undefined;
    if (plan) return plan;
    if (ready) await cache.put(ready, null, { expiresAt: Date.now() });
    throw new AudioTagError('temporary', '文件资料已丢失，请刷新目录。');
  }
  async function pack(plan: TaggedPlan, picture: Awaited<ReturnType<typeof pictureOf>>, writes: Write[]) {
    const packed = packPlan(plan, picture);
    const asset = packed.asset;
    if (asset && !savedPictures.has(asset.key)) {
      // A tiny marker avoids downloading a full image just to check if it exists.
      const marker = 'saved:' + asset.key;
      if (await cache.get(marker) !== true) writes.push({ key: asset.key, value: asset.value }, { key: marker, value: true });
    }
    return packed;
  }
  async function exact(id: string, track: AudioTrack, readRange: ReadRange, material: Material,
    { reserved, deferred, overflow }: { reserved: boolean; deferred?: boolean; overflow?: boolean }): Promise<PreparedFile> {
    const { tags, expiresAt } = material;
    const picture = await pictureOf(tags);
    const identity = tags.cover ? { ...tags, cover: { mimeType: tags.cover.mimeType, description: tags.cover.description, digest: picture!.digest } } : tags;
    const inputKey = (tags.lyrics ? 'tag-input:lyrics-v2:' : 'tag-input:') + await hash([track.format, track.source, track.sourceInfo, identity]);
    const index = await cache.get(inputKey) as Index | undefined;
    const previous = index?.planKey && await cache.get(index.planKey) as unknown as StoredPlan | undefined;
    const writes: Write[] = [];
    let info: FileInfo;
    let pictureKey: string | undefined;
    if (previous) info = previous.content;
    else {
      const { prepare } = await import('./prepare');
      const plan = await prepare({ format: track.format, sourceInfo: track.sourceInfo, tags, readRange, signal: ctx.signal });
      info = plan.content;
      info.modifiedAt = (index?.info?.contentId === info.contentId && index.info.modifiedAt) || new Date().toISOString();
      const packed = await pack(plan, picture, writes);
      pictureKey = packed.asset?.key;
      writes.push({ key: planKey(info.contentId), value: packed.plan as unknown as Json },
        { key: inputKey, value: { planKey: planKey(info.contentId), info } });
    }
    // A deferred reference remains stable from the first listing through background preparation.
    if (deferred) writes.push({ key: seedKey(id), value: track.facts });
    const fileRef = deferred ? deferredRef(id, track.source)
      : JSON.stringify({ version: 2, source: track.source, planKey: planKey(info.contentId), readyKey: readyKey(id) });
    const file = { fileRef, info };
    writes.push(...readyWrites(id, overflow ? { ...file, reservationOverflow: true } : file, expiresAt, ctx.metadataRefresh, reserved));
    await writeBatch(cache, writes);
    if (pictureKey) savedPictures.add(pictureKey);
    return file;
  }
  async function freeze(key: string, track: AudioTrack, readRange: ReadRange, material: Material, info: FileInfo) {
    const { prepare } = await import('./prepare');
    const plan = await prepare({ format: track.format, sourceInfo: track.sourceInfo, tags: material.tags, readRange, signal: ctx.signal, reserveBytes });
    plan.content = info;
    const writes: Write[] = [];
    const packed = await pack(plan, await pictureOf(material.tags), writes);
    await writeBatch(cache, writes);
    if (packed.asset) savedPictures.add(packed.asset.key);
    // Concurrent opens must return the first complete representation, including its dependency lifetime.
    return await cache.putIfAbsent!(key, { plan: packed.plan, expiresAt: material.expiresAt } as unknown as Json) as unknown as SavedReservation;
  }
  return { get, exact, freeze };
}
