import {
  ByteVector, Id3v2Tag, Id3v2FrameClassType, Id3v2FrameIdentifiers,
  Id3v2Synchronized as SyncedFrame, Id3v2SynchronizedLyricsFrame as SyncedText, Id3v2SynchronizedTextType, Id3v2TimestampFormat,
  Id3v2UnsynchronizedLyricsFrame, Id3v2TagHeaderFlags, Picture, PictureType, StringType,
} from 'node-taglib-sharp';
import type { Tag } from 'node-taglib-sharp';
import type { AudioTags } from './types';
import { renderLyrics } from './lyrics';

export function applyTags(tag: Tag, tags: AudioTags, includeCover = true): void {
  if (tags.title !== undefined) tag.title = tags.title;
  if (tags.artists !== undefined) tag.performers = [...tags.artists];
  if (tags.album !== undefined) tag.album = tags.album;
  if (tags.albumArtists !== undefined) tag.albumArtists = [...tags.albumArtists];
  if (tags.track !== undefined) {
    tag.track = tags.track.number;
    if (tags.track.total !== undefined) tag.trackCount = tags.track.total;
  }
  if (tags.disc !== undefined) {
    tag.disc = tags.disc.number;
    if (tags.disc.total !== undefined) tag.discCount = tags.disc.total;
  }
  if (includeCover && tags.cover !== undefined) tag.pictures = [Picture.fromFullData(
    ByteVector.fromByteArray(tags.cover.data), PictureType.FrontCover, tags.cover.mimeType,
    tags.cover.description ?? '',
  )];
}
function id3Lyrics(tag: Id3v2Tag, lyrics: NonNullable<AudioTags['lyrics']>): void {
  const rendered = renderLyrics(lyrics, 'mp3');
  const frames = tag.getFramesByClassType<Id3v2UnsynchronizedLyricsFrame>(Id3v2FrameClassType.UnsynchronizedLyricsFrame);
  // Some players only read the first USLT. Retain pre-existing language-specific tracks after it.
  const retained = [];
  for (const frame of frames) {
    if (frame.language === 'XXX' && rendered.tags.has(frame.description)) tag.removeFrame(frame);
    else if (rendered.tags.has('')) { tag.removeFrame(frame); retained.push(frame); }
  }
  for (const [description, text] of rendered.tags) {
    const frame = Id3v2UnsynchronizedLyricsFrame.fromData(description, 'XXX', StringType.UTF16);
    frame.text = text;
    tag.addFrame(frame);
  }
  for (const frame of retained) tag.addFrame(frame);
  if (!rendered.sync.length) return;
  const existing = tag.getFramesByClassType<SyncedFrame>(Id3v2FrameClassType.SynchronizedLyricsFrame)
    .find(frame => !frame.description && frame.language === 'XXX' && frame.textType === Id3v2SynchronizedTextType.Lyrics);
  const frame = existing ?? SyncedFrame.fromInfo('', 'XXX', Id3v2SynchronizedTextType.Lyrics, StringType.UTF16);
  frame.format = Id3v2TimestampFormat.AbsoluteMilliseconds;
  frame.text = rendered.sync.map(cue => new SyncedText(cue.time, cue.text));
  if (!existing) tag.addFrame(frame);
}
export function applyId3(tag: Id3v2Tag, tags: AudioTags): void {
  const existingDate = tag.getTextAsString(Id3v2FrameIdentifiers.TDRC!);
  tag.flags &= ~Id3v2TagHeaderFlags.FooterPresent;
  tag.version = 3;
  applyTags(tag, tags);
  const date = tags.date ?? existingDate;
  if (tags.date !== undefined || existingDate) {
    // Set v2.3 native date frames explicitly; do not rely on the library's v2.4 date conversion.
    const parts = /^(\d{4})(?:-(\d{2})-(\d{2}))?/.exec(date);
    tag.setTextFrame(Id3v2FrameIdentifiers.TYER!, parts?.[1] ?? '');
    tag.setTextFrame(Id3v2FrameIdentifiers.TDAT!, parts?.[2] && parts[3] ? parts[3] + parts[2] : '');
  }
  if (tags.lyrics !== undefined) id3Lyrics(tag, tags.lyrics);
  // UTF-16 with BOM is valid in v2.3, including when replacing legacy Latin-1 text with Chinese.
  for (const frame of tag.frames) if ('textEncoding' in frame) frame.textEncoding = StringType.UTF16;
}
