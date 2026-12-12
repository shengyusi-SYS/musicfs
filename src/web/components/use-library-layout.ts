import { nanoid } from 'nanoid';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Layout, LayoutNode, SourceInstance } from '../../contracts/management';
import { ApiError, type Api } from '../api';
import { appendNodes } from '../pages/layout-draft';
import { beginBatch, cancelBatch, changed, committed, editLayout, editorFor, travelLayout, type LayoutEditor } from './layout-history';

type Write = { snapshot: LayoutEditor; intent: 'auto' | 'begin' | 'finish' };
const layoutKey = ['layout'];
const empty: LayoutNode[] = [];

export function useLibrarySession(api: Api, active: boolean) {
  const instances = useQuery({ queryKey: ['instances'], queryFn: ({ signal }) => api.instances(signal), enabled: active });
  const layout = useLibraryLayout(api, instances.data, active);
  return { instances, layout };
}

function useLibraryLayout(api: Api, instances: SourceInstance[] | undefined, active: boolean) {
  const client = useQueryClient();
  const layout = useQuery({ queryKey: layoutKey, enabled: active && !!instances?.length, queryFn: ({ signal }) => api.layout(signal) });
  const [local, setLocal] = useState<LayoutEditor | null>(null);
  const [saved, setSaved] = useState(0);
  const writing = useRef(false);
  const mutation = useMutation({
    onMutate: () => client.cancelQueries({ queryKey: layoutKey }),
    mutationFn: async ({ snapshot }: Write) => {
      const value = await api.saveLayout(snapshot.base.revision, snapshot.nodes);
      // A different tab can publish again between the compare-and-set and the response read.
      if (value.revision !== snapshot.base.revision + 1) throw new ApiError(409, { error: 'conflict' });
      return value;
    },
    onSuccess: (value, { snapshot, intent }) => {
      client.setQueryData<Layout>(layoutKey, previous => previous && previous.revision > value.revision ? previous : value);
      setLocal(current => {
        const next = committed(current ?? snapshot, value);
        return intent === 'begin' ? beginBatch(next) : next;
      });
      setSaved(Date.now());
      // Only published paths depend on the layout. Keep source and playlist snapshots warm.
      void client.invalidateQueries({ queryKey: ['library', 'directory'] });
    },
    onError: async error => {
      if (error instanceof ApiError && error.status === 409) await client.invalidateQueries({ queryKey: layoutKey });
    },
    onSettled: () => { writing.current = false; }
  });

  const editor = editorFor(local, layout.data);
  const dirty = !!editor && changed(editor);
  const organizing = !!editor?.beforeBatch;
  const nodes = editor?.nodes;
  const defaults = useQuery({ queryKey: ['library', 'layout-default', instances?.map(instance => [instance.id, instance.epoch, instance.name])],
    queryFn: ({ signal }) => api.defaultLayout(signal), enabled: active && nodes === null && !!instances?.length });
  const displayed = nodes === null ? instances?.length === 0 ? empty : defaults.data : nodes;
  const conflictResponse = mutation.error instanceof ApiError && mutation.error.status === 409;
  const conflicted = conflictResponse || !!(editor && layout.data && layout.data.revision > editor.base.revision);
  const locked = conflicted || mutation.isPending && mutation.variables.intent !== 'auto';
  const disabled = !displayed || locked;

  const { mutate } = mutation;
  const submit = useCallback((snapshot: LayoutEditor, intent: Write['intent'], done?: () => void) => {
    if (writing.current) return;
    writing.current = true;
    mutate({ snapshot, intent }, done ? { onSuccess: done } : undefined);
  }, [mutate]);
  const pending = dirty && !organizing && !conflicted && !mutation.isPending && !mutation.isError ? editor : null;
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => submit(pending, 'auto'), 800);
    return () => clearTimeout(timer);
  }, [pending, submit]);
  const unsaved = dirty || mutation.isPending;
  useEffect(() => {
    if (!unsaved) return;
    function warn(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  function update(next: LayoutEditor) {
    if (next === editor) return;
    setLocal(next);
    if (!mutation.isPending) mutation.reset();
  }
  function change(next: Layout['nodes']) {
    if (editor && !disabled) update(editLayout(editor, next));
  }
  function travel(direction: 'undo' | 'redo') {
    if (editor && !locked) update(travelLayout(editor, direction));
  }
  function createFolder(parentId: string | null, name: string) {
    if (disabled || !displayed || !name.trim()) return;
    const node: LayoutNode = { id: nanoid(), kind: 'group', name: name.trim(), children: [] };
    change(appendNodes(displayed, parentId, [node]));
    return node;
  }
  function beginOrganizing() {
    if (!editor || organizing || disabled || writing.current) return;
    if (dirty) submit(editor, 'begin');
    else update(beginBatch(editor));
  }
  function cancelOrganizing() {
    if (editor && !writing.current) update(cancelBatch(editor));
  }
  function save(done?: () => void) {
    if (!editor || conflicted || writing.current) return;
    if (dirty) submit(editor, 'finish', done);
    else { cancelOrganizing(); done?.(); }
  }
  async function discard() {
    if (writing.current) return;
    if (conflictResponse && layout.data?.revision === editor?.base.revision && !(await layout.refetch()).isSuccess) return;
    setLocal(null); setSaved(0); mutation.reset();
  }

  return { nodes: displayed, automatic: nodes === null, dirty, disabled, conflicted, locked, history: editor?.history ?? { past: [], future: [] },
    error: layout.error ?? (nodes === null ? defaults.error : null), saveError: conflicted ? null : mutation.error,
    loading: layout.isPending || nodes === null && !displayed && defaults.isPending, saving: mutation.isPending, saved,
    reload: () => void (nodes === null && !layout.error ? defaults.refetch() : layout.refetch()), change, createFolder, discard,
    undo: () => travel('undo'), redo: () => travel('redo'), save, organizing, beginOrganizing, finishOrganizing: save, cancelOrganizing };
}
export type LibraryLayout = ReturnType<typeof useLibraryLayout>;
