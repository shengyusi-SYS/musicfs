import equal from 'fast-deep-equal';
import type { Layout } from '../../contracts/management';

type Nodes = Layout['nodes'];
type History = { past: Nodes[]; future: Nodes[] };
export type LayoutEditor = {
  base: Layout;
  nodes: Nodes;
  history: History;
  beforeBatch: History | null;
};

// Null is an actual undo target: it restores automatic layout, not a copy of today's folders.
function withPast(history: History, nodes: Nodes): History {
  return { past: [...history.past.slice(-49), nodes], future: [] };
}

export function changed(editor: LayoutEditor) {
  return !equal(editor.nodes, editor.base.nodes);
}

export function editorFor(local: LayoutEditor | null, published: Layout | undefined): LayoutEditor | null {
  if (!published) return local;
  // Never carry undo targets across another client's revision. Keep unsaved edits for conflict handling.
  if (local && (local.base.revision >= published.revision || changed(local))) return local;
  return { base: published, nodes: published.nodes, history: { past: [], future: [] },
    beforeBatch: local?.beforeBatch ? { past: [], future: [] } : null };
}

export function editLayout(editor: LayoutEditor, nodes: Nodes): LayoutEditor {
  if (equal(editor.nodes, nodes)) return editor;
  return { ...editor, nodes, history: withPast(editor.history, editor.nodes) };
}

export function travelLayout(editor: LayoutEditor, direction: 'undo' | 'redo'): LayoutEditor {
  const { past, future } = editor.history;
  const nodes = (direction === 'undo' ? past : future).at(-1);
  if (nodes === undefined) return editor;
  const history = direction === 'undo' ? { past: past.slice(0, -1), future: [...future, editor.nodes] }
    : { past: [...past, editor.nodes], future: future.slice(0, -1) };
  return { ...editor, nodes, history };
}

export function beginBatch(editor: LayoutEditor): LayoutEditor {
  return { ...editor, beforeBatch: editor.history, history: { past: [], future: [] } };
}

export function cancelBatch(editor: LayoutEditor): LayoutEditor {
  return editor.beforeBatch ? { ...editor, nodes: editor.base.nodes, history: editor.beforeBatch, beforeBatch: null } : editor;
}

export function committed(editor: LayoutEditor, base: Layout): LayoutEditor {
  // A batch is one action outside the organizer. During autosave the user can keep editing or undo.
  const history = editor.beforeBatch ? withPast(editor.beforeBatch, editor.base.nodes) : editor.history;
  return { base, nodes: equal(editor.nodes, base.nodes) ? base.nodes : editor.nodes, history, beforeBatch: null };
}
