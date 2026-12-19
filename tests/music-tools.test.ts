import { expect, test } from 'bun:test';
import Ajv from 'ajv';
import type { AudioAdapter, AudioTrack, Context } from '@musicfs/plugin-api';
import { faultOf } from '@musicfs/plugin-api/source';
import { audioFiles, metadataExpiry, musicPage, musicSettings } from '@musicfs/plugin-api/music';
import { createAudioFiles } from '@musicfs/audio-tags';
import { cover, fixture } from '../packages/audio-tags/test-fixtures';
import { memoryCache } from '@musicfs/plugin-api/testing';

function context() {
  return { instanceId: 'music', config: {}, privateState: null, signal: new AbortController().signal,
    fetch, audio: createAudioFiles, cache: memoryCache() } satisfies Context;
}

test('one declaration drives default settings, validation and the identity of a source', async () => {
  const settings = musicSettings({ label: 'Audio', qualities: ['lossless', 'normal'], defaultQuality: 'normal',
    labels: { lossless: 'Lossless', normal: 'Normal' }, properties: { channel: { type: 'string', default: 'demo' } } });
  const plugin = settings.plugin(new Ajv().compile(settings.schema));
  const ctx = context();
  const config = await plugin.validateConfig(ctx, {});
  expect(config).toMatchObject({ ok: true, value: { label: 'Audio', channel: 'demo', audio: settings.policy({}) } });
  expect(plugin.contentConfiguration({ metadataCacheDays: 0 })).toEqual(plugin.contentConfiguration({}));
  expect(plugin.contentConfiguration({ channel: 'other' })).not.toEqual(plugin.contentConfiguration({}));
  expect(await plugin.validateConfig(ctx, { audio: { qualities: ['normal', 'lossless'] } })).toMatchObject({
    ok: false, error: { kind: 'invalid_config', fields: [{ path: '/audio/qualities' }] }
  });
  expect(metadataExpiry({ metadataCacheDays: 0 })).toBeNull();
});

function recording() {
  const input = fixture('mp3');
  const track: AudioTrack = { format: 'mp3', facts: 'Title', source: 'original', sourceInfo: input.info };
  const adapter: AudioAdapter = {
    read: () => input.readRange, describe: () => ({ format: 'mp3', sourceInfo: input.info }),
    tags: async title => ({ title: String(title) })
  };
  return { input, adapter, track };
}

test('lazy listing and stat do no I/O, first Range freezes the file and later listings reuse it', async () => {
  const ctx = context();
  const { input, adapter, track } = recording();
  const lazy = { id: 'listing', modifiedAt: new Date().toISOString() };
  const files = () => audioFiles(ctx, adapter);
  const [candidate] = await files().lookup([track], { lazy });
  const { info, fileRef } = candidate!.file!;
  expect(info!.size).toBeGreaterThan(input.info.size);
  expect(await files().stat(fileRef)).toEqual(info!);
  expect(input.requests).toHaveLength(0);
  const result = await files().open(fileRef, { expectedContentId: info!.contentId, range: { start: 0, end: 2 } });
  expect(await new Response(result!.body).text()).toBe('ID3');
  const [repeat] = await files().lookup([track], { lazy: { ...lazy, id: 'next' } });
  expect(repeat!.file).toEqual(candidate!.file!);
  expect(await files().stat('{"version":2,"song":12}')).toBeUndefined();
});

function lazyRecording() {
  const ctx = context();
  const { adapter, track } = recording();
  const files = () => audioFiles(ctx, adapter);
  const list = async (id: string) => (await files().lookup([track], { lazy: { id, modifiedAt: '2026-10-01T00:00:00Z' } }))[0]!.file!;
  return { ctx, adapter, files, list };
}

test('opening a previously unplayed file after expiry leaves the new listing intact', async () => {
  const { ctx, files, list } = lazyRecording();
  const old = await list('first');
  for (const [key, item] of ctx.cache.values) if (key.startsWith('reservation:')) item.expiresAt = 0;
  const current = await list('second');
  expect(current.fileRef).not.toBe(old.fileRef);
  const opened = await files().open(old.fileRef, { expectedContentId: old.info!.contentId, range: { start: 0, end: 2 } });
  expect(await new Response(opened!.body).text()).toBe('ID3');
  expect(await list('third')).toEqual(current);
});

test('oversized metadata replaces a reservation on the next listing without changing the advertised size in place', async () => {
  const { adapter, files, list } = lazyRecording();
  const picture = new Uint8Array(600_000);
  picture.set(cover);
  adapter.tags = async () => ({ cover: { mimeType: 'image/png', data: picture }, lyrics: { original: 'x'.repeat(270_000) } });
  const first = await list('first');
  await expect(files().open(first.fileRef, { expectedContentId: first.info!.contentId })).rejects.toMatchObject({ fault: { kind: 'content_changed' } });
  const exact = await list('second');
  expect(exact.info!.size).toBeGreaterThan(first.info!.size);
  expect(await files().stat(first.fileRef)).toEqual(first.info!);
});

test('shared assets load once per refresh and an absent lyric shortens only the dependent file lifetime', async () => {
  const ctx = context();
  const { adapter, track } = recording();
  let albums = 0, lyrics = 0;
  adapter.tags = async (song, assets) => ({
    album: await assets.get('album:1', async () => { albums++; return 'Album'; }),
    ...await assets.artworkAndLyrics({ lyrics: { key: String(song), async load() {
      lyrics++;
      return song === 'A' ? { original: 'Words' } : {};
    } } })
  });
  const tracks = ['A', 'B'].map(id => ({ ...track, source: id, facts: id }));
  const prepare = async (scope: Context) => Promise.all((await audioFiles(scope, adapter).lookup(tracks)).map(c => c.prepare()));
  const before = Date.now();
  await prepare(ctx);
  const lifetimes = [...ctx.cache.values].filter(([key]) => key.startsWith('ready:'))
    .map(([, entry]) => Math.round((entry.expiresAt! - before) / 86_400_000));
  expect(lifetimes.sort((a, b) => a - b)).toEqual([30, 365]);
  await prepare(ctx);
  expect([albums, lyrics]).toEqual([1, 2]);
  const refresh = { ...ctx, metadataRefresh: 'reload' };
  await prepare(refresh);
  await prepare(refresh);
  expect([albums, lyrics]).toEqual([2, 4]);
});

test('page checkpoints keep all versions of an occurrence together and count hidden tracks', async () => {
  const ctx = context();
  const { adapter, track } = recording();
  const files = audioFiles(ctx, adapter);
  const page = musicPage(ctx, files, { concurrency: 1, coldFiles: 1 });
  const versions = ['one', 'two'].map(name => ({ entryId: name, name, track: { ...track, source: name } }));
  const more = await page.append([{ files: [], missingVersions: 1 }, { files: versions }, { files: versions }]);
  expect(more).toBeFalse();
  expect(page.result()).toMatchObject({ consumed: 2, page: {
    items: [{ name: 'one' }, { name: 'two' }], statistics: { tracks: 2, hiddenTracks: 1, missingVersions: 1, files: 2 }
  } });
});

test('a rate-limited cover is reported even if a parallel lyric request fails first', async () => {
  const ctx = context();
  ctx.fetch = Object.assign(async () => new Response(null, { status: 429, headers: { 'retry-after': '13' } }), { preconnect: fetch.preconnect });
  const { adapter, track } = recording();
  adapter.tags = (_, assets) => assets.artworkAndLyrics({ cover: { key: 'art', url: 'https://fixture.invalid/art' },
    lyrics: { key: 'song', async load() { throw new Error('network'); } } });
  const page = musicPage(ctx, audioFiles(ctx, adapter));
  const failure = await page.append([{ files: [{ entryId: '1', name: '1', track }] }]).catch(faultOf);
  expect(failure).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 13 });
  expect(page.consumed).toBe(0);
});

test('the same lower quality serves two targets without repeating a lookup or counting a duplicate file', async () => {
  const settings = musicSettings({ label: 'Audio', qualities: ['high', 'normal', 'low'], defaultQuality: 'normal',
    labels: { high: 'High', normal: 'Normal', low: 'Low' } });
  const rounds: string[][] = [];
  const result = await settings.select<string, string>({ audio: { mode: 'multiple', qualities: ['high', 'normal'], missingQuality: 'fallback' } },
    ['a', 'a', 'b'], {
      key: id => id,
      async locate(batch) {
        rounds.push(batch.map(({ track, quality }) => track + '/' + quality));
        return batch.map(({ track, quality }) => quality === 'normal' && track === 'a' ? 'normal' : null);
      },
      qualityOf: () => 'normal', identityOf: name => name
    });
  expect(rounds).toEqual([['a/high', 'a/normal', 'b/high', 'b/normal'], ['b/low']]);
  expect(result.get('a')).toEqual({ variants: ['normal'], fallbackVersions: 1, deduplicatedVersions: 1, missingVersions: 0 });
  expect(result.get('b')?.missingVersions).toBe(2);
});

test('a deferred HEAD selects immutable bytes even if a new plan replaces the ready index before GET', async () => {
  const ctx = context();
  const { adapter, track } = recording();
  const initial = audioFiles(ctx, adapter);
  const [a] = await initial.lookup([track], { lazy: true });
  expect(a!.file!.info).toBeUndefined();
  const ref = a!.file!.fileRef;
  const first = await initial.stat(ref);
  const read = async () => {
    const result = await audioFiles(ctx, adapter).open(ref, { expectedContentId: first!.contentId });
    return new Uint8Array(await new Response(result!.body).arrayBuffer());
  };
  const bytes = await read();
  adapter.tags = async () => ({ title: 'Updated' });
  const replace = audioFiles({ ...ctx, fileInfo: 'required', metadataRefresh: 'new' }, adapter);
  const [fresh] = await replace.lookup([track], { lazy: true });
  const updated = await fresh!.prepare();
  expect(updated.info.contentId).not.toBe(first!.contentId);
  expect(await audioFiles(ctx, adapter).stat(ref)).toEqual(updated.info);
  expect(await read()).toEqual(bytes);
});

test('lost plans invalidate the ready pointer, while missing plans never serve raw audio', async () => {
  const ctx = context();
  const { adapter, track } = recording();
  const files = () => audioFiles(ctx, adapter);
  const file = await (await files().lookup([track]))[0]!.prepare();
  const { planKey, source } = JSON.parse(file.fileRef);
  expect(await files().stat(JSON.stringify({ version: 2, source, planKey }))).toEqual(file.info);
  ctx.cache.values.delete(planKey);
  await expect(files().stat(file.fileRef)).rejects.toMatchObject({ fault: { kind: 'temporary' } });
  const [next] = await files().lookup([track]);
  expect(next!.file).toBeUndefined();
  expect((await next!.prepare()).info.contentId).toBe(file.info.contentId);
});
