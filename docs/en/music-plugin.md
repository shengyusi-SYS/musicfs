# Use the host audio service

[简体中文](../music-plugin.md) · [Start from the sample](plugin-authoring.md)

Use the sample's `stat` and `open` for files that already have complete tags. When a provider returns audio, artwork and lyrics separately, the host can join them into the file your player reads. A plugin can also implement its own tagging.

For the examples below, declare `"apiRange": ">=0.1.14 <0.2.0"` in `manifest.json`. The service itself is available from 0.1.13. The examples below belong in the configuration module, build script and plugin entry. See [AudioAdapter and AudioFiles](../../packages/plugin-api/src/index.ts) for the exact types.

## 1. Generate the form and validator from one declaration

```ts
import { musicSettings } from '@musicfs/plugin-api/music';

export const settings = musicSettings({
  label: 'My music',
  qualities: ['lossless', 'normal'],
  labels: { lossless: 'FLAC', normal: 'MP3' },
  defaultQuality: 'normal'
});
```

Call `await buildPlugin(directory, destination, { schema: settings.schema })` in the kit's build script. Keep `config.schema.json` in the manifest's `files`. The builder generates the Ajv validator and writes the same schema into the ZIP. Keep the sample's dependency notice step.

In the entry module, import `validate` from `./generated-config.mjs` and spread `...settings.plugin(validate, translations)` into your `SourcePlugin`. It supplies validation, shared translations, naming fields, counters and metadata refresh. Use `properties` for extra fields such as a sign-in channel. Each instance has its own quality and retention settings. Changing only retention preserves the catalogue and login.

## 2. Supply source bytes and song data

```ts
import type { AudioAdapter, AudioLyrics, Context } from '@musicfs/plugin-api';
import { audioFiles, basicTags } from '@musicfs/plugin-api/music';

function files(ctx: Context, read: AudioAdapter['read'], loadLyrics: (id: string) => Promise<AudioLyrics>) {
  return audioFiles(ctx, {
    read,
    async tags(facts, assets) {
      const song = facts as { id: string; title: string; artist: string; coverUrl?: string };
      const tags = basicTags({ title: song.title, artists: [song.artist] });
      const extras = await assets.artworkAndLyrics({
        ...(song.coverUrl && { cover: { key: song.coverUrl, url: song.coverUrl } }),
        lyrics: { key: song.id, load: () => loadLyrics(song.id) }
      });
      return { ...tags, ...extras };
    }
  });
}
```

Share one service object per source call. Use the current `ctx.fetch` and cancellation signal in the callbacks.

| Plugin input | Host behavior |
|---|---|
| `read(source, sourceInfo)` returns a reader for inclusive ranges of the original audio | Reads the necessary container structures and maps final file ranges to tags and audio |
| `tags(facts, assets)` supplies title, artists and album. Use `assets.get(key, load)` for album details | Shares asset requests and expires the file index with its dependencies |
| `assets.artworkAndLyrics({ cover: { key, url }, lyrics: { key, load } })`, both optional | Fetches JPEG or PNG and preserves timed lyrics, translation and romanization |
| Lazy modes also need `describe(source)` to derive size, format and content identity from a durable reference | Lists files before generating the tagged representation on first open |

Metadata defaults to 365 days. Zero keeps it indefinitely. Confirmed missing values (`null` or an empty object) expire within 30 days. Throw failures for temporary or rate-limited responses so they stay retryable.

### Supply lyrics

Return the available original, translation and romanization as plain text or LRC from `loadLyrics`. Keep the line version. For word timing, pass readable enhanced LRC (`elrc`), YRC or QRC in `wordTimed`. If the word edition has its own translation or romanization clock, set `wordTimed.translation` and `wordTimed.romanization`.

```ts
const lyrics: AudioLyrics = {
  original: '[00:01.20]One day',
  translation: '[00:01.20]有一天',
  wordTimed: { format: 'elrc', original: '[00:01.200]<00:01.200>One <00:01.700>day<00:02.100>' }
};
```

The host matches translations by time so a missing line never shifts the rest. MP3 carries bilingual text in `USLT` and word timing in `SYLT`. FLAC, M4A and APE use enhanced LRC in the primary field. If the line edition has more complete lyrics or translations, that bilingual text stays primary and the word edition goes in `SYNCEDLYRICS`. Players control language selection, layout and highlighting.

## 3. Page by song occurrence

Use `settings.select(config, tracks, lookup)` to resolve multiple qualities. It deduplicates inputs and calls `locate` once per round. Batch requests as your provider allows and return actual versions in input order, with `null` for confirmed unavailability. Supply a recording `key`, a `qualityOf` function and a file `identityOf` function. Fallback follows declaration order by default. Use `lowerQualities` when encodings share a tier. Repeated songs still appear in playlist order.

```ts
import { musicPage, type MusicRow } from '@musicfs/plugin-api/music';
import type { AudioFiles, Context } from '@musicfs/plugin-api';

async function listBatch(ctx: Context, audio: AudioFiles, rows: MusicRow[]) {
  const page = musicPage(ctx, audio);
  await page.append(rows);
  return page.result();
}
```

Each row represents one occurrence. Put all actual versions in `files`. Each file needs `entryId`, `name` and `track: { source, sourceInfo, format, facts }`. Keep `source` stable and use temporary URLs only inside the call's `reader`. Advance the cursor by `consumed` so hidden tracks and multiple qualities resume correctly. When appending several batches, end the page when `append` returns `false`.

| Call | Behavior |
|---|---|
| `append(rows)` | Prepare exact files up front for MP3, FLAC, M4A or APE |
| `append(rows, true)` | List immediately and determine size on individual stat or bulk preparation |
| `append(rows, { id, modifiedAt })` | Share one generation and ISO timestamp across a scan. MP3, FLAC and M4A can reserve 1 MiB and freeze tags on first open. APE or a cache without atomic writes uses deferred preparation |

The helper prepares exact files when `ctx.fileInfo === 'required'`. Delegate reads to `audio.stat(fileRef)` and `audio.open(fileRef, request)`. An `undefined` result means the plugin handles its own raw reference.

## 4. Handle sessions and test offline

[`sourceRunner`](../../packages/plugin-api/src/source.ts) creates a client with `state` and `changed` per call and returns an `Outcome`. A confirmed credential change travels with the result even if a later read fails. Use `rateLimited(message, response)` to preserve the server's retry delay.

Mock the provider requests and use the kit's in-memory cache and real audio service to check listing sizes, first open and seeking. In a test file at the root of the author kit, use the following imports.

```ts
import { memoryCache } from '@musicfs/plugin-api/testing';
import { createAudioFiles } from './testing/audio.mjs';

const services = { cache: memoryCache(), audio: createAudioFiles };
```

Spread `...services` into the test `Context`. Reuse the same cache for a single instance across listing and file reads. Keep the test module out of the plugin ZIP.
