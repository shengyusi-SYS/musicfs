import type { Sources, SourceStamp } from '../sources';
import type { LibraryStore, Layout, LayoutNode, Snapshot, SnapshotKey } from './types';
import type { FileNamingPolicy } from '../../contracts/file-naming';
import type { MountEntryChange } from '../../contracts/mounts';
import { namedView, projectPublishedEntries } from './published-views';

/** Map a publication to visible folders using saved snapshots only; never warm a source. */
export async function publishedPaths(sources: Pick<Sources, 'instances'>, store: LibraryStore, stamp: SourceStamp, key: SnapshotKey): Promise<string[]> {
  return resolvePaths(sources, store, stamp, key, await store.layout());
}

async function resolvePaths(sources: Pick<Sources, 'instances'>, store: LibraryStore, stamp: SourceStamp, key: SnapshotKey, layout: Layout): Promise<string[]> {
  const starts: { path: string; sourceId: string; directoryRef?: string }[] = [];
  let instancePath: string | undefined;
  if (layout.nodes === null) {
    const instances = await namedView(await sources.instances());
    const instance = instances.entries.find(item => item.id === stamp.id);
    if (!instance) return [];
    instancePath = '/' + instance.pathName;
    if (key.kind === 'roots') return [instancePath];
  } else {
    const visit = async (nodes: LayoutNode[], parent: string): Promise<void> => {
      for (const node of (await namedView(nodes)).entries) {
        const path = parent + '/' + node.pathName;
        if (node.kind === 'group') await visit(node.children, path);
        else if (node.instanceId === stamp.id) starts.push({ path, sourceId: node.sourceId, ...(node.directoryRef === undefined ? {} : { directoryRef: node.directoryRef }) });
      }
    };
    await visit(layout.nodes, '');
    if (key.kind === 'roots') return starts.map(item => item.path);
  }
  const roots = (await store.snapshot(stamp.id, { kind: 'roots', ref: '' }))?.value;
  if (!roots || roots.kind !== 'roots' || roots.stamp.epoch !== stamp.epoch || roots.stamp.pluginRevision !== stamp.pluginRevision
    || roots.stamp.pluginGeneration !== stamp.pluginGeneration) return [];
  const namedRoots = (await namedView(projectPublishedEntries(roots))).entries.filter(root => root.kind === 'directory');
  const pending = instancePath ? namedRoots.map(root => ({ path: instancePath + '/' + root.pathName, ref: root.directoryRef, ancestors: new Set<string>() }))
    : starts.flatMap(start => {
      const root = namedRoots.find(root => root.id === start.sourceId);
      return root ? [{ path: start.path, ref: start.directoryRef ?? root.directoryRef, ancestors: new Set<string>() }] : [];
    });
  const saved = new Map<string, Promise<{ pathName: string; directoryRef: string }[]>>();
  const directories = (ref: string) => {
    let value = saved.get(ref);
    if (!value) {
      value = (async () => {
        const snapshot = (await store.snapshot(stamp.id, { kind: 'directory', ref }))?.value;
        if (!snapshot || snapshot.kind !== 'directory' || snapshot.stamp.epoch !== stamp.epoch
          || snapshot.stamp.pluginRevision !== stamp.pluginRevision || snapshot.stamp.pluginGeneration !== stamp.pluginGeneration) return [];
        const header = await store.snapshotHeader(stamp.id, { kind: 'directory', ref });
        const entries = await namedView(projectPublishedEntries(snapshot, header?.fileNamingPolicy));
        return entries.entries.flatMap(entry => entry.kind === 'directory' ? [{ pathName: entry.pathName, directoryRef: entry.directoryRef }] : []);
      })();
      saved.set(ref, value);
    }
    return value;
  };
  const paths: string[] = [];
  for (let index = 0; index < pending.length; index++) {
    const current = pending[index]!;
    if (current.ref === key.ref) { paths.push(current.path); continue; }
    if (current.ancestors.has(current.ref)) continue;
    const ancestors = new Set(current.ancestors).add(current.ref);
    for (const child of await directories(current.ref)) pending.push({ path: current.path + '/' + child.pathName, ref: child.directoryRef, ancestors });
  }
  return [...new Set(paths)];
}

/** Compare names in the visible listing, not source IDs or unprojected names. */
export async function publishedUpdate(sources: Pick<Sources, 'instances'>, store: LibraryStore, stamp: SourceStamp, key: SnapshotKey,
  { current, previous, policy }: { current: Snapshot; previous: Snapshot | null; policy?: FileNamingPolicy | undefined }) {
  const layout = await store.layout();
  const paths = await resolvePaths(sources, store, stamp, key, layout);
  const changes: MountEntryChange[] = [];
  // A custom layout displays its saved aliases, not the source's root names.
  if (!paths.length || key.kind === 'roots' && layout.nodes !== null) return { paths, changes };
  const [after, before] = await Promise.all([
    namedView(projectPublishedEntries(current, policy)),
    namedView(previous ? projectPublishedEntries(previous, policy) : [])
  ]);
  const children = [
    ...before.entries.flatMap(entry => after.byName.get(entry.pathName)?.kind === entry.kind ? []
      : [{ name: entry.pathName, kind: entry.kind, action: 'removed' as const }]),
    ...after.entries.flatMap(entry => before.byName.get(entry.pathName)?.kind === entry.kind ? []
      : [{ name: entry.pathName, kind: entry.kind, action: 'added' as const }])
  ];
  for (const path of paths) for (const { name, kind, action } of children) changes.push({ path: `${path}/${name}`, kind, action });
  return { paths, changes };
}
