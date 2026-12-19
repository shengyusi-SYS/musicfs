import { SourceFailure } from '@musicfs/plugin-api/source';
import type { AudioFormat, AudioTags, FileInfo, PluginFault, ReadRange } from '@musicfs/plugin-api';
export type { AudioFormat, AudioTags, ReadRange } from '@musicfs/plugin-api';

export type TagSegment =
  | { kind: 'bytes'; base64: string }
  | { kind: 'zeros'; size: number }
  | { kind: 'source'; start: number; end: number };
/** Cacheable exact byte description; source ranges are inclusive and contain no locator. */
export type TaggedPlan = {
  version: 1;
  format: AudioFormat;
  source: FileInfo;
  content: FileInfo;
  segments: TagSegment[];
};
export type PrepareOptions = {
  format: AudioFormat;
  sourceInfo: FileInfo;
  readRange: ReadRange;
  tags: AudioTags;
  signal: AbortSignal;
  /** Fix final length at sourceInfo.size + reserveBytes using legal container padding. Not supported for APE. */
  reserveBytes?: number;
};
export class AudioTagError extends SourceFailure {
  constructor(readonly kind: PluginFault['kind'], message: string) {
    super({ kind, message });
    this.name = 'AudioTagError';
  }
}
/** Metadata cannot fit the selected exact-size representation; the plugin may publish a new representation. */
export class AudioReservationError extends AudioTagError {
  constructor(message: string) {
    super('not_supported', message);
    this.name = 'AudioReservationError';
  }
}
