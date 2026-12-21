import { generateLrc, parseLrc, parseQrc, parseYrc } from '@gondola-lyrics/kit';
import { getEnrichedLineContentText, removeTimeOffset, type EnrichedLyric } from '@gondola-lyrics/model';
import type { AudioFormat, AudioLyrics, LyricTracks } from '@musicfs/plugin-api';

type Cue = { time: number; text: string };
const parsers = { elrc: parseLrc, yrc: parseYrc, qrc: parseQrc };
const fields = {
  main: { flac: 'LYRICS', ape: 'Lyrics', m4a: '©lyr', mp3: '' },
  synced: { flac: 'SYNCEDLYRICS', ape: 'SyncedLyrics', m4a: 'SYNCEDLYRICS' },
  original: { flac: 'LYRICS_ORIGINAL', ape: 'LyricsOriginal', m4a: 'LYRICS_ORIGINAL', mp3: 'original' },
  translation: { flac: 'LYRICS_TRANSLATION', ape: 'LyricsTranslation', m4a: 'LYRICS_TRANSLATION', mp3: 'translation' },
  romanization: { flac: 'LYRICS_ROMANIZATION', ape: 'LyricsRomanization', m4a: 'LYRICS_ROMANIZATION', mp3: 'romanization' },
};

function timeline(tracks: LyricTracks, format: keyof typeof parsers = 'elrc') {
  if (!tracks.original) return;
  const { lyric } = parsers[format]({
    original: tracks.original,
    ...(tracks.translation && { translations: tracks.translation }),
    ...(tracks.romanization && { romans: tracks.romanization }),
  }, { annotationTolerance: 10 }); // LRC centiseconds can truncate an upstream millisecond clock.
  if (lyric.lines.length) return lyric;
}

function hasWords(lyric: EnrichedLyric | undefined): lyric is EnrichedLyric {
  return !!lyric?.lines.some(line => line.content?.words.some(word => word.time && word.text.trim()));
}

// ID3v2 SYLT uses absolute times. Whitespace precedes the next syllable, including a new line.
function syllables(lyric: EnrichedLyric): Cue[] {
  const cues: Cue[] = [];
  const add = (start: number, text: string) => cues.push({
    time: Math.max(0, removeTimeOffset(start, lyric.meta?.offset ?? 0)), text,
  });
  for (const line of lyric.lines) {
    if (!line.content || !line.time) continue;
    let prefix = cues.length ? '\n' : '';
    if (!line.content.words.length) {
      if (line.content.text) add(line.time.start, prefix + line.content.text);
      continue;
    }
    for (const word of line.content.words) {
      if (!word.time) { prefix += word.text; continue; }
      add(word.time.start, prefix + word.text);
      prefix = '';
    }
  }
  return cues.sort((a, b) => a.time - b.time);
}

// Enhanced LRC closes the last syllable with a time tag, without a vendor-specific duration suffix.
function endTag(ms: number) {
  const minutes = String(Math.floor(ms / 60000)).padStart(2, '0');
  const seconds = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  return '<' + minutes + ':' + seconds + '.' + String(ms % 1000).padStart(3, '0') + '>';
}

// The parser already aligned annotations on the source clock. Never zip two files by row number.
function bilingual(lyric: EnrichedLyric, enhanced: boolean) {
  const lrc = generateLrc(lyric, { wordTiming: enhanced ? 'angle' : 'none' });
  const rows = lrc.original.split('\n');
  const result = rows.splice(0, rows.length - lyric.lines.length);
  const existing = new Set<string>();
  for (const line of lyric.lines) {
    const text = getEnrichedLineContentText(line.content).trim();
    if (text) existing.add(line.time?.start + ':' + text);
  }
  const count = existing.size;
  let translated = 0;
  for (const [index, line] of lyric.lines.entries()) {
    const row = rows[index]!;
    const last = enhanced ? line.content?.words.findLast(word => word.time)?.time : undefined;
    result.push(last?.end !== undefined && last.end > last.start ? row + endTag(last.end) : row);
    for (const entry of line.annotation?.translations ?? []) {
      const text = entry.text.trim();
      const key = line.time?.start + ':' + text;
      if (!text || text === '//' || existing.has(key)) continue;
      existing.add(key);
      translated++;
      result.push(row.slice(0, row.indexOf(']') + 1) + text);
    }
  }
  return { ...lrc, count, translated, main: result.join('\n') };
}

/** A player reading only the primary field gets both languages. Additional fields keep tracks selectable. */
export function renderLyrics(input: AudioLyrics = {}, format: AudioFormat) {
  const word = input.wordTimed;
  const lines = word || input.translation || input.original?.includes('<') ? timeline(input) : undefined;
  const candidate = word ? timeline({ ...input, ...word }, word.format) : undefined;
  const words = hasWords(candidate) ? candidate : hasWords(lines) ? lines : undefined;
  const timed = words && bilingual(words, format !== 'mp3');
  const line = lines && lines !== words ? bilingual(lines, false) : undefined;
  const translation = input.translation ?? timed?.translations;
  const romanization = input.romanization ?? timed?.romans;
  // Editions may have different clocks or a truncated word track. Prefer the fuller bilingual text.
  let main = timed?.main ?? input.original;
  if (line && (!timed || line.translated > timed.translated
      || line.translated === timed.translated && (line.count > timed.count || format === 'mp3')))
    main = line.translated ? line.main : input.original;
  if (main && input.translation && !line?.translated && !timed?.translated
      && input.translation.trim() !== main.trim() && input.translation.trim() !== '//'
      && !timeline({ original: input.translation }))
    main = main.trimEnd() + '\n\n' + input.translation.trim();
  const tags = new Map<string, string>();
  if (main) tags.set(fields.main[format], main);
  if (format !== 'mp3' && timed && timed.main !== main) tags.set(fields.synced[format], timed.main);
  if (input.original && input.original !== main) tags.set(fields.original[format], input.original);
  if (translation) tags.set(fields.translation[format], translation);
  if (romanization) tags.set(fields.romanization[format], romanization);
  return { tags, sync: format === 'mp3' && words ? syllables(words) : [] };
}
