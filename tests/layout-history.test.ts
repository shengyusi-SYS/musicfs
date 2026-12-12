import { expect, test } from 'bun:test';
import type { Layout, LayoutNode } from '../src/contracts/management';
import { beginBatch, cancelBatch, changed, committed, editLayout, editorFor, travelLayout } from '../src/web/components/layout-history';

const folder = (name: string): LayoutNode[] => [{ kind: 'group', id: 'playlist', name, children: [] }];
const automatic: Layout = { revision: 0, nodes: null };
const first: Layout = { revision: 1, nodes: folder('first') };
const second: Layout = { revision: 2, nodes: folder('second') };
const start = editorFor(null, automatic)!;
const saved = committed(editLayout(start, first.nodes), first);

test('autosave keeps undo and redo, including restoration of automatic layout', () => {
  const undone = travelLayout(saved, 'undo');
  expect(undone.nodes).toBeNull();
  expect(changed(undone)).toBe(true);
  const restored = committed(undone, { revision: 2, nodes: null });
  expect(changed(restored)).toBe(false);
  expect(travelLayout(restored, 'redo').nodes).toEqual(first.nodes);
});

test('edits and undo during a pending write survive its response and use the new revision', () => {
  const submitted = editLayout(start, first.nodes);
  for (const newer of [editLayout(submitted, second.nodes), travelLayout(submitted, 'undo')]) {
    const local = committed(newer, first);
    expect(local.base).toBe(first);
    expect(local.nodes).toEqual(newer.nodes);
    expect(changed(local)).toBe(true);
  }
});

test('a batch has independent undo, restores the pre-batch history on cancel and commits as one action', () => {
  const batch = beginBatch(saved);
  expect(travelLayout(batch, 'undo')).toBe(batch);
  const edits = editLayout(editLayout(batch, folder('temporary')), second.nodes);
  expect(travelLayout(edits, 'undo').nodes).toEqual(folder('temporary'));
  expect(cancelBatch(edits)).toEqual(saved);
  const done = committed(edits, second);
  expect(done.beforeBatch).toBeNull();
  expect(travelLayout(done, 'undo').nodes).toEqual(first.nodes);
  expect(travelLayout(travelLayout(done, 'undo'), 'undo').nodes).toBeNull();
});

test('another revision resets obsolete history without silently replacing or rebasing pending edits', () => {
  const clean = editorFor(saved, second)!;
  expect(clean.nodes).toEqual(second.nodes);
  expect(clean.history.past).toEqual([]);
  const dirty = editLayout(saved, folder('pending'));
  expect(editorFor(dirty, second)).toBe(dirty);
  expect(dirty.base.revision).toBe(1);
});
