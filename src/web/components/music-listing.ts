import { t } from '../i18n';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import type { DirectoryStatus, LayoutNode, SourceInstance } from '../../contracts/management';
import type { RefreshView } from '../../contracts/refreshes';
import { ApiError, type Api } from '../api';
import { findNode } from '../pages/layout-draft';
import { childLayoutLocation, exportedLocation, sourceLocation, type MusicEntry, type MusicLocation } from './music-navigation';

export type SourceRoot = Awaited<ReturnType<Api['roots']>>[number];
export type SourceDirectory = SourceRoot & { nested?: true };
export type MusicListing = { entries: MusicEntry[]; status: DirectoryStatus | null; source?: { instanceId: string; pluginId: string; directoryRef?: string } };
type ListingData = { entries: (Omit<MusicEntry, 'location'> & { directoryRef?: string; path?: string })[]; status: DirectoryStatus | null; source?: NonNullable<MusicListing['source']> };
export function rootsQuery(api: Api, instance: SourceInstance | undefined) {
  return { queryKey: ['roots', instance?.id, instance?.epoch], queryFn: ({ signal }: { signal: AbortSignal }) => api.roots(instance!.id, signal), enabled: !!instance };
}

/** The root response already contains the full account listing and the stable source IDs. */
export function rootListing(location: MusicLocation, roots: SourceRoot[] | undefined): MusicListing | undefined {
  const target = location.target;
  if (target.kind !== 'source' || target.directoryRef !== undefined || !roots) return;
  const ancestors = [...location.ancestors, { name: location.name, target }];
  return { status: null, entries: roots.map(({ name, sourceId, directoryRef }) => ({
    name, kind: 'directory', modifiedAt: '',
    location: { name, ancestors, target: { kind: 'source', instanceId: target.instanceId, directoryRef, sourceId } }
  })) };
}

export const pendingRefreshId = (error: Error | null | undefined) => error instanceof ApiError ? error.refreshOperationId : undefined;

export function invalidateListings(client: QueryClient, view: Pick<RefreshView, 'instanceId' | 'scope' | 'operationId'>) {
  // A cold read can join a different folder's active job. Retry all callers waiting
  // for this operation, even when their directory is outside the completed scope.
  return client.invalidateQueries({ predicate: ({ queryKey, state }) =>
    pendingRefreshId(state.error) === view.operationId || affectedByRefresh(queryKey, view)
  }, { cancelRefetch: false });
}

function affectedByRefresh(key: readonly unknown[], { instanceId, scope }: Pick<RefreshView, 'instanceId' | 'scope'>) {
  const roots = scope.kind === 'instance' || scope.directoryRef === undefined;
  if (key[0] === 'roots') return roots && key[1] === instanceId;
  if (key[0] === 'directory-status') return key[1] === instanceId;
  if (key[0] !== 'library') return false;
  if (key[1] === 'layout-default') return roots;
  if (key[1] === 'directory') return true; // Published paths can span multiple sources.
  return key[1] === 'source' && key[2] === instanceId &&
    (scope.kind === 'instance' || scope.kind === 'directory' && !!scope.recursive || key[4] === scope.directoryRef);
}

export function layoutSource(nodes: LayoutNode[], location: MusicLocation) {
  const node = location.target.kind === 'layout' ? findNode(nodes, location.target.nodeId) : undefined;
  return node?.kind === 'source' ? node : undefined;
}
/** The left organizer pane always navigates the original account, even when opened from a renamed shortcut. */
export function sourcePerspective(instance: SourceInstance, location: MusicLocation, nodes: LayoutNode[], roots: SourceRoot[] | undefined) {
  const account = sourceLocation(instance);
  const alias = layoutSource(nodes, location);
  const root = roots?.find(item => item.sourceId === alias?.sourceId);
  if (!alias || !root || location.target.kind !== 'layout') return account;
  const crumb = (name: string, directoryRef: string) => ({ name,
    target: { kind: 'source' as const, instanceId: instance.id, sourceId: root.sourceId, directoryRef } });
  const path = [account, crumb(root.name, root.directoryRef)];
  if (alias.directoryRef && alias.directoryRef !== root.directoryRef) path.push(crumb(alias.name, alias.directoryRef));
  for (const entry of [...location.ancestors, location]) {
    if (entry.target.kind === 'layout' && entry.target.nodeId === alias.id && entry.target.directoryRef)
      path.push(crumb(entry.name, entry.target.directoryRef));
  }
  return { ...path.at(-1)!, ancestors: path.slice(0, -1) };
}
/** Root IDs follow the plugin's current root; only a selected child pins an opaque directory ref. */
export function sourceDirectory(location: MusicLocation, roots: SourceRoot[] | undefined, nodes: LayoutNode[]): SourceDirectory | undefined {
  const target = location.target; if (target.kind === 'export') return;
  const alias = layoutSource(nodes, location);
  const ref = target.directoryRef ?? alias?.directoryRef;
  const root = roots?.find(root => root.sourceId === (target.kind === 'source' ? target.sourceId : alias?.sourceId))
    ?? roots?.find(root => root.directoryRef === ref)
    ?? roots?.find(root => location.ancestors.some(crumb => crumb.target.kind === 'source' && crumb.target.directoryRef === root.directoryRef));
  if (!root) return;
  return ref === undefined || ref === root.directoryRef ? root : { sourceId: root.sourceId, directoryRef: ref, name: location.name, nested: true };
}
export function listingQuery(api: Api, location: MusicLocation, instances: SourceInstance[], nodes: LayoutNode[], roots: SourceRoot[] | undefined) {
  const target = location.target; const alias = layoutSource(nodes, location);
  const instanceId = target.kind === 'source' ? target.instanceId : alias?.instanceId;
  const instance = instances.find(value => value.id === instanceId);
  const root = alias ? roots?.find(root => root.sourceId === alias.sourceId) : undefined;
  const directoryRef = target.kind === 'export' ? undefined : target.directoryRef ?? alias?.directoryRef ?? root?.directoryRef;
  const source = instanceId ? { instanceId, pluginId: instance?.pluginId ?? '', ...(directoryRef === undefined ? {} : { directoryRef }) } : undefined;
  const sourceId = alias?.sourceId ?? (target.kind === 'source' ? target.sourceId : undefined) ?? roots?.find(root => root.directoryRef === directoryRef)?.sourceId;
  return {
    source,
    queryKey: target.kind === 'export' ? ['library', 'directory', target.path] : ['library', 'source', instanceId, instance?.epoch, directoryRef],
    enabled: target.kind === 'export' || !!instance && directoryRef !== undefined && (!alias || !!root),
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<ListingData> => target.kind === 'export'
      ? api.browseDirectory(target.path, signal) : api.browseSourceDirectory(source!.instanceId, source!.directoryRef, signal),
    select: (value: ListingData): MusicListing => ({ ...value, ...(source ? { source } : {}), entries: value.entries.map(entry => {
      if (entry.kind !== 'directory') return entry;
      if (target.kind === 'export') return { ...entry, location: exportedLocation(entry.path!) };
      const entrySourceId = sourceId ?? roots?.find(root => root.directoryRef === entry.directoryRef)?.sourceId;
      const childTarget: MusicLocation['target'] = target.kind === 'layout'
        ? { kind: 'layout', nodeId: target.nodeId, directoryRef: entry.directoryRef! }
        : { kind: 'source', instanceId: source!.instanceId, directoryRef: entry.directoryRef!, ...(entrySourceId === undefined ? {} : { sourceId: entrySourceId }) };
      return { ...entry, location: { name: entry.name, target: childTarget, ancestors: [...location.ancestors, { name: location.name, target }] } };
    }) })
  };
}
export function groupListing(nodes: LayoutNode[], location: MusicLocation): MusicListing | undefined {
  if (location.target.kind !== 'layout') return;
  const node = findNode(nodes, location.target.nodeId);
  const children = location.target.nodeId === '' ? nodes : node?.kind === 'group' ? node.children : undefined;
  return children ? { status: null, entries: children.map(child => ({ name: child.name, kind: 'directory', modifiedAt: '', location: childLayoutLocation(location, child) })) } : undefined;
}
export function useMusicListing(api: Api, location: MusicLocation, instances: SourceInstance[], nodes: LayoutNode[]) {
  const alias = layoutSource(nodes, location);
  const instanceId = location.target.kind === 'source' ? location.target.instanceId : alias?.instanceId;
  const instance = instances.find(instance => instance.id === instanceId);
  const roots = useQuery(rootsQuery(api, instance));
  const query = listingQuery(api, location, instances, nodes, roots.data);
  const listing = useQuery(query);
  const local = rootListing(location, roots.data) ?? groupListing(nodes, location);
  const missing = alias && roots.isSuccess && !roots.data.some(root => root.sourceId === alias.sourceId);
  const error = instanceId && !instance ? new Error(t("此音乐来源已删除")) : roots.error ?? (missing ? new Error(t("此音乐内容已不在来源中")) : listing.error);
  return { data: local ?? listing.data, roots: roots.data,
    source: listing.data?.source ?? query.source,
    isPending: !local && listing.isPending && !error,
    error,
    refetch: () => roots.isError || !query.enabled ? instance && roots.refetch() : listing.refetch() };
}
