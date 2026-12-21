# Host audio service

Desktop and Worker inject `createAudioFiles` through the public [audio adapter](../plugin-api/src/index.ts). The core sees the same file description and stream as for any other source. Plugin authors use the [music helpers](../../docs/en/music-plugin.md).

| Module | Owns |
|---|---|
| `files.ts` | Batched lookups, stable references, lazy generations, stat and open |
| `assets.ts` | Shared requests, explicit refresh IDs and the shortest dependency lifetime |
| `plans.ts`, `storage.ts` | Immutable file layouts, first-write selection, artwork shared by digest and range-aware reads |
| `lyrics.ts` | Source clocks, bilingual text, word cues and container field names. Players choose presentation |
| `prepare.ts`, `tags.ts`, `m4a.ts` | Container boundaries and tag encoding, loaded on the first preparation miss |
| `read.ts`, `open.ts`, `bytes.ts` | Bounded structure reads, inclusive byte intervals, cancellation and streamed output |

A plan stores tag bytes, zero padding and source ranges. It never stores a playback URL. Files with fixed reservations keep the first complete layout. If tags exceed the reservation, the next listing publishes an exact replacement. Previously advertised bytes keep their original identity.

MP3 and APE can use a single `readMany` call for small head and tail windows. FLAC and M4A follow their container structure. The plugin decides how to merge source requests. M4A uses the pinned node-taglib-sharp renderer to initialize empty user data. Keep the empty-tag and relocated-offset tests when updating that dependency.
