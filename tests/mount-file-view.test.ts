import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createMountFileView } from '../src/hosts/desktop/mount-file-view';
import type { FileDescription, FileView, ViewEntry } from '../src/core/library';

const initialTime = '2026-01-01T00:00:00.000Z';
const file = (path = '/song.mp3'): FileDescription => ({ kind: 'file', path, name: 'song.mp3', etag: 'one', modifiedAt: initialTime,
  handle: { stamp: { id: 'source', epoch: 1, pluginId: 'fixture', pluginRevision: 'one', pluginGeneration: 1 },
    fileRef: 'original-ref', content: { contentId: 'one', size: 4, mediaType: 'audio/mpeg' } } });
const signal = () => new AbortController().signal;

test('private mount dates persist and advance only for changed final bytes or source identity at that path', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'musicfs-mount-versions-'));
  let current = file(), now = Date.parse(initialTime), opens = 0;
  const unused = async (): Promise<never> => { throw new Error('Unused'); };
  const view: FileView = { list: unused, statMany: unused, stat: async () => current,
    open: async value => { opens++; return { content: value.handle.content, servedRange: null, body: new Blob(['test']).stream() }; } };
  const options = { view, path: join(directory, 'versions.sqlite'), now: () => now };
  let mounted = createMountFileView(options);
  try {
    const first = await mounted.files.stat(current.path, signal());
    expect(first.modifiedAt).not.toBe(initialTime);
    expect(current.modifiedAt).toBe(initialTime);
    expect((await mounted.files.stat(current.path, signal())).modifiedAt).toBe(first.modifiedAt);
    mounted.close(); mounted = createMountFileView(options);
    expect((await mounted.files.stat(current.path, signal())).modifiedAt).toBe(first.modifiedAt);
    now -= 60_000;
    // References may embed changed plans. The visible native path is still the same.
    current = structuredClone(current); current.handle.fileRef = 'new-plan-ref'; current.handle.content.contentId = 'two'; current.etag = 'two';
    const changed = await mounted.files.stat(current.path, signal());
    expect(Date.parse(changed.modifiedAt)).toBe(Date.parse(first.modifiedAt) + 1000);
    current.handle.stamp.epoch++;
    const reauthorized = await mounted.files.stat(current.path, signal());
    expect(Date.parse(reauthorized.modifiedAt)).toBe(Date.parse(changed.modifiedAt) + 1000);
    expect(opens).toBe(0);
  } finally { mounted.close(); await rm(directory, { recursive: true, force: true }); }
});

test('batch mount metadata preserves unchanged files, original entry keys and failures without extra source calls', async () => {
  const one = file('/one.mp3'), two = file('/two.mp3');
  const entries: ViewEntry[] = [one, two, { kind: 'file', path: '/unavailable.mp3', name: 'unavailable.mp3', modifiedAt: initialTime }];
  const failure = new Error('Unavailable');
  let batches = 0;
  const unused = async (): Promise<never> => { throw new Error('No per-file preparation or read'); };
  const view: FileView = { list: async () => entries, stat: unused, open: unused, statMany: async values => {
    batches++; expect(values).toBe(entries); return new Map<ViewEntry, FileDescription | Error>([[entries[0]!, one], [entries[1]!, two], [entries[2]!, failure]]);
  } };
  const mounted = createMountFileView({ path: ':memory:', view, now: () => Date.parse(initialTime) });
  try {
    expect(await mounted.files.list('/', signal())).toBe(entries); expect(batches).toBe(0);
    const first = await mounted.files.statMany(entries, signal());
    one.handle.content.contentId = 'changed';
    const next = await mounted.files.statMany(entries, signal());
    const beforeOne = first.get(one) as FileDescription, afterOne = next.get(one) as FileDescription;
    expect(afterOne.modifiedAt).not.toBe(beforeOne.modifiedAt);
    expect((next.get(two) as FileDescription).modifiedAt).toBe((first.get(two) as FileDescription).modifiedAt);
    expect(next.get(entries[2]!)).toBe(failure); expect(batches).toBe(2);
    expect(one.modifiedAt).toBe(initialTime); expect(afterOne.handle).toBe(one.handle);
  } finally { mounted.close(); }
});
