import { expect, test } from 'bun:test';
import { parseBuffer } from 'music-metadata';
import type { AudioLyrics } from '@musicfs/plugin-api';
import { open, prepare } from '../packages/audio-tags/src';
import { renderLyrics } from '../packages/audio-tags/src/lyrics';
import { fixture, parseApe } from '../packages/audio-tags/test-fixtures';

const lyrics: AudioLyrics = {
  original: '[00:01.20]One day\n[00:05.52]新生',
  translation: '[00:01.20]一日\n[00:05.52]Rebirth',
  wordTimed: { format: 'yrc', original: '[1203,2400](1203,497,0)One (1700,400,0)day\n[5520,1000](5520,260,0)新(5780,420,0)生' },
};
const enhanced = '[00:01.203]<00:01.203>One <00:01.700>day<00:02.100>\n[00:01.203]一日\n'
  + '[00:05.520]<00:05.520>新<00:05.780>生<00:06.200>\n[00:05.520]Rebirth';

for (const format of ['mp3', 'flac', 'm4a', 'ape'] as const) {
  test(format + ': the primary tag carries both languages and the file retains word timing', async () => {
    const source = fixture(format);
    const signal = new AbortController().signal;
    const plan = await prepare({ format, tags: { lyrics }, sourceInfo: source.info, readRange: source.readRange, signal });
    const file = await open(plan, source.readRange, undefined, signal);
    const bytes = new Uint8Array(await new Response(file.body).arrayBuffer());
    if (format === 'ape') {
      const tag = parseApe(bytes.subarray(source.audioStart + source.audio.length));
      expect(tag.getItem('Lyrics')?.text).toEqual([enhanced]);
      return;
    }
    const parsed = await parseBuffer(bytes, { mimeType: source.info.mediaType, size: bytes.length });
    const native = Object.values(parsed.native).flat();
    if (format === 'mp3') {
      expect(native.find(tag => tag.id === 'USLT')?.value).toMatchObject({
        descriptor: '', text: '[00:01.200]One day\n[00:01.200]一日\n[00:05.520]新生\n[00:05.520]Rebirth',
      });
      expect(native.find(tag => tag.id === 'SYLT')?.value).toMatchObject({
        timeStampFormat: 2, contentType: 1, syncText: [{ timestamp: 1203, text: 'One' }, { timestamp: 1700, text: ' day' },
          { timestamp: 5520, text: '\n新' }, { timestamp: 5780, text: '生' }],
      });
    } else expect(native.find(tag => tag.id === (format === 'flac' ? 'LYRICS' : '©lyr'))?.value).toBe(enhanced);
  });
}

test('missing, duplicate and placeholder translations never shift later lines or invent timestamps', () => {
  const original = '[00:01.00][00:05.00]Hi\n[00:02.00]Here\n[00:03.00]There\n[00:04.00]Again';
  const translation = '[00:02.000]//\n[00:03.000]There\n[00:04.000]再来\n[00:05.000]嗨\n[00:09.000]尾声';
  const output = renderLyrics({ original, translation, wordTimed: { format: 'yrc', original: 'broken' } }, 'mp3');
  expect(output.tags.get('')).toBe('[00:01.000]Hi\n[00:02.000]Here\n[00:03.000]There\n[00:04.000]Again\n[00:04.000]再来\n[00:05.000]Hi\n[00:05.000]嗨');
  expect(output.tags.get('translation')).toBe(translation);
  expect(output.sync).toEqual([]);
  expect(renderLyrics({ original: 'First\nLast', translation: '开头\n结尾' }, 'mp3').tags.get('')).toBe('First\nLast\n\n开头\n结尾');
  expect(renderLyrics({ original: '[00:00.00]Hi', translation: '嗨' }, 'flac').tags.get('LYRICS')).toBe('[00:00.00]Hi\n\n嗨');
});

test('an incompatible word timeline stays available without displacing aligned bilingual lyrics', () => {
  const tracks = { ...lyrics, wordTimed: { format: 'qrc', original: '<QrcInfos><Lyric_1 LyricType="1" LyricContent="[1500,800]One(1500,300) day(1850,100)"/></QrcInfos>' } } as const;
  const result = renderLyrics(tracks, 'flac');
  expect(result.tags.get('LYRICS')).toContain('[00:01.200]一日');
  expect(result.tags.get('SYNCEDLYRICS')).toBe('[00:01.500]<00:01.500>One <00:01.850>day<00:01.950>');
  const elrc = renderLyrics({ original: '[offset:100]\n' + result.tags.get('SYNCEDLYRICS') }, 'mp3');
  expect(elrc.sync).toEqual([{ time: 1400, text: 'One' }, { time: 1750, text: ' day' }]);
});

test('a partial word edition cannot truncate the primary text when the translation covers only the first line', () => {
  const result = renderLyrics({ original: '[00:01]Hi\n[00:02]Bye', translation: '[00:01]嗨',
    wordTimed: { format: 'yrc', original: '[1000,600](1000,200,0)Hi' } }, 'm4a');
  expect(result.tags.get('©lyr')).toBe('[00:01.000]Hi\n[00:01.000]嗨\n[00:02.000]Bye');
  expect(result.tags.get('SYNCEDLYRICS')).toContain('<00:01.000>Hi<00:01.200>');
});
