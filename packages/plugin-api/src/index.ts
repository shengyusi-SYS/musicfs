/** Serializable data exchanged between a source plugin and its host. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type HostKind = 'desktop' | 'worker';
export type ByteRange = { start: number; end: number };
/** statistics are additive, nonnegative integer counters for this page, never running totals. */
export type WorkProgress = { completed: number; total: number; unit: string };
export type Page<T> = { items: T[]; nextCursor?: string; statistics?: Record<string, number>; progress?: WorkProgress };
export type MessageTranslation = { key: string; values?: Record<string, string | number> };
export type DisplayMessage = { message: string; translation?: MessageTranslation | undefined };
export type FieldError = DisplayMessage & { path: string };

export interface PluginManifest {
  formatVersion: 1;
  id: string;
  name: string;
  /** Optional localized plugin names; instance names and filesystem paths remain user data. */
  nameTranslations?: Record<string, string>;
  version: string;
  apiRange: string;
  hosts: Partial<Record<HostKind, string>>;
  configVersion: number;
  stateVersion: number;
  files: string[];
}

export interface PluginFault extends DisplayMessage {
  kind: 'invalid_config' | 'needs_auth' | 'not_found' | 'unavailable'
    | 'rate_limited' | 'temporary' | 'not_supported' | 'content_changed';
  retryAfterSeconds?: number;
  fields?: FieldError[];
}

/** A renewed credential can be valid even when the subsequent operation fails. */
export type Outcome<T> = { nextPrivateState?: Json } & (
  | { ok: true; value: T }
  | { ok: false; error: PluginFault }
);

export interface Context {
  instanceId: string;
  config: Json;
  privateState: Json;
  signal: AbortSignal;
  fetch: typeof fetch;
  /** On a preparation pass, list must return exact info for each file, or an explicit fault. */
  fileInfo?: 'required';
  /** Explicit metadata refresh operation; reuse fresh assets within this ID, never overwrite published plans. */
  metadataRefresh?: string;
  /** Optional host storage for small, serializable plugin data, isolated to this source revision. */
  cache?: PluginCache;
  /** Optional MusicFS audio service. Pass the effective context so scoped fetch budgets cover artwork too. */
  audio?: (ctx: Context, adapter: AudioAdapter) => AudioFiles;
  /** Optional host work allowance for this invocation; plugins may checkpoint before starting more work. */
  workBudget?: { readonly remaining: number };
}

export interface PluginCache {
  /** undefined means missing or expired; a cached null is a valid value. */
  get(key: string): Promise<Json | undefined>;
  /** Optional batched lookup, aligned with input keys; missing/expired values remain undefined. */
  getMany?(keys: string[]): Promise<(Json | undefined)[]>;
  /** Omit expiresAt for immutable data needed by published file references. Times are Unix milliseconds. */
  put(key: string, value: Json, options?: { expiresAt?: number }): Promise<void>;
  /** Optional atomic batch with the same expiry and source-revision rules as put. */
  putMany?(items: { key: string; value: Json; expiresAt?: number }[]): Promise<void>;
  /** Atomically store without expiry if missing/expired; otherwise return the existing winner, including null. */
  putIfAbsent?(key: string, value: Json): Promise<Json>;
}

export interface Configuration {
  schema: JsonObject;
  /** Optional plugin-owned display translations, keyed by BCP 47 language and original message. */
  translations?: Record<string, Record<string, string>>;
  ui?: { order?: string[]; widgets?: Record<string, 'password' | 'textarea' | 'uri'> };
}

/** Optional display facts obtained during listing, independent of fileRef and audio bytes.
 * Conventional music fields: title, artist (string[]), album, albumArtist (string[]),
 * track, disc, index (one-based directory order), quality, id. Other sources may declare their own fields.
 */
export type FileNamingFacts = { identity: string; fields: Record<string, string | number | string[]> };

export type Entry =
  | { kind: 'directory'; entryId: string; name: string; directoryRef: string }
  | { kind: 'file'; entryId: string; name: string; fileRef: string;
      /** Complete metadata for these exact bytes, never a size hint or a temporary locator. */
      info?: FileInfo;
      /** identity excludes global directory position; repeated occurrences are allocated by the host. */
      naming?: FileNamingFacts;
      /** Opt in to background preparation for bulk attributes. Single stat/open still resolve this file on demand. */
      deferredInfo?: true };
export type Root = { sourceId: string; name: string; directoryRef: string };
export type FileInfo = { contentId: string; size: number; mediaType: string;
  /** Optional ISO timestamp for this byte representation, independent of directory refresh time. */
  modifiedAt?: string };
export type ReadRequest = { expectedContentId: string; range?: ByteRange };
export type ReadResult = {
  content: FileInfo;
  servedRange: ByteRange | null;
  body: ReadableStream<Uint8Array>;
};

export type AuthAction =
  | { kind: 'start' }
  | { kind: 'poll'; challengeId: string }
  | { kind: 'submit'; challengeId: string; input: Json }
  | { kind: 'cancel'; challengeId: string };
export type AuthStep =
  | { kind: 'waiting'; challengeId: string; expiresAt: string; message: string; qrCode?: string; qrImage?: string; url?: string }
  | { kind: 'input'; challengeId: string; expiresAt: string; message: string; configuration: Configuration }
  | { kind: 'complete'; accountName?: string }
  | { kind: 'expired'; message: string }
  | { kind: 'cancelled' };

export interface SourcePlugin {
  configuration: Configuration;
  /** Pure identity of config fields that affect content/authentication. Omit retention policy only. */
  contentConfiguration?(config: Json): Json;
  /** Understands Context.metadataRefresh for deliberate, paged refreshes of music metadata. */
  metadataRefresh?: true;
  /** Optional display labels for counters reported by this plugin's pages. */
  statistics?: Record<string, string>;
  /** Optional template field labels. Listing already owns these facts; naming must not fetch audio or extra metadata. */
  naming?: { fields: Record<string, string> };
  validateConfig(ctx: Context, candidate: Json): Promise<Outcome<Json>>;
  roots(ctx: Context, cursor?: string): Promise<Outcome<Page<Root>>>;
  list(ctx: Context, directory: string, cursor?: string): Promise<Outcome<Page<Entry>>>;
  stat(ctx: Context, file: string): Promise<Outcome<FileInfo>>;
  open(ctx: Context, file: string, request: ReadRequest): Promise<Outcome<ReadResult>>;
  authenticate?(ctx: Context, action: AuthAction): Promise<Outcome<AuthStep>>;
  /** Optional session maintenance. needed is local/pure; only renew holds an instance lease. */
  renewal?: {
    needed(ctx: Context): boolean | Promise<boolean>;
    renew(ctx: Context): Promise<Outcome<null>>;
  };
  /** Pure candidate conversions; the host validates and atomically activates their outputs. */
  migrateConfig?(input: { fromVersion: number; config: Json; state: Json }): Json;
  migrateState?(input: { fromVersion: number; state: Json; config: Json }): Json;
  /** Pure validation of the target state against its candidate configuration. */
  validateState?(input: { config: Json; state: Json }): boolean;
}
export type AudioFormat = 'mp3' | 'flac' | 'ape' | 'm4a';
/** Independent, readable tracks. Preserve the line version when the provider also offers word timing. */
export type LyricTracks = { original?: string; translation?: string; romanization?: string };
export type AudioLyrics = LyricTracks & {
  /** Plaintext only. Translation and romanization here use the word track's timeline. */
  wordTimed?: LyricTracks & { format: 'yrc' | 'qrc' | 'elrc'; original: string };
};
export type AudioTags = {
  title?: string;
  artists?: string[];
  album?: string;
  albumArtists?: string[];
  date?: string;
  track?: { number: number; total?: number };
  disc?: { number: number; total?: number };
  cover?: { mimeType: string; data: Uint8Array; description?: string };
  lyrics?: AudioLyrics;
};
export type ReadRange = ((range: ByteRange, signal: AbortSignal) => Promise<ReadResult>) & {
  /** Optional preparation optimization. Results correspond to the requested closed ranges in order. */
  readMany?: (ranges: readonly ByteRange[], signal: AbortSignal) => Promise<ReadResult[]>;
};

/** Durable identity and catalogue facts. Never include a temporary playback URL. */
export interface AudioTrack {
  source: Json;
  sourceInfo: FileInfo;
  format: AudioFormat;
  facts: Json;
}
export interface AudioAssets {
  /** Expiry of every dependency read here is inherited by the prepared file. */
  get<T extends Json>(key: string, load: () => Promise<T>): Promise<T>;
  /** Supply native lyrics and/or one cover URL. The host caches, fetches and joins the assets. */
  artworkAndLyrics(input: {
    cover?: { key: string; url: string };
    lyrics?: { key: string; load: () => Promise<AudioLyrics> };
  }): Promise<Pick<AudioTags, 'cover' | 'lyrics'>>;
}
export interface AudioAdapter {
  /** The source validates its own durable reference before creating a reader. */
  read(source: Json, info: FileInfo): ReadRange;
  tags(facts: Json, assets: AudioAssets): Promise<AudioTags>;
  /** Required only for lazy files. Derive the exact upstream facts without fetching the audio. */
  describe?(source: Json): Pick<AudioTrack, 'sourceInfo' | 'format'>;
}
export type AudioFile = { fileRef: string; info?: FileInfo };
export type PreparedFile = { fileRef: string; info: FileInfo };
export interface AudioCandidate {
  /** Available for a cache hit or a lazy catalogue entry. */
  file?: AudioFile;
  /** A temporary reader may reuse a location just resolved by the platform. */
  prepare(reader?: ReadRange): Promise<PreparedFile>;
}
export interface AudioFiles {
  /** One batched lookup in input order. Lazy entries are ready for listing without an origin read. */
  lookup(tracks: AudioTrack[], options?: { lazy?: { id: string; modifiedAt: string } | true; parallelAssets?: boolean }): Promise<AudioCandidate[]>;
  /** Undefined means the source owns the reference, e.g. a raw file from an earlier release. */
  stat(fileRef: string): Promise<FileInfo | undefined>;
  open(fileRef: string, request: ReadRequest): Promise<ReadResult | undefined>;
}
