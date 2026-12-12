import { expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { LayoutNode, SourceInstance } from '../src/contracts/management';
import { ApiError, type Api } from '../src/web/api';
import { currentLayoutLocation, exportedMusic, layoutLocation, sourceLocation, type MusicLocation } from '../src/web/components/music-navigation';
import { groupListing, invalidateListings, listingQuery, rootListing, sourceDirectory, sourcePerspective } from '../src/web/components/music-listing';
import { editNode, moveToFolder } from '../src/web/pages/layout-draft';

const instance: SourceInstance = { id: 'account', pluginId: 'example', name: '音乐账号', epoch: 1, config: {} };
const alias: LayoutNode = { id: 'alias', name: '我的歌单', kind: 'source', instanceId: instance.id, sourceId: 'playlists' };
const original: LayoutNode[] = [{ id: 'folder', kind: 'group', name: '常听', children: [alias] }, { id: 'other', kind: 'group', name: '出门', children: [] }];
const roots = [{ sourceId: 'playlists', name: '来源中的歌单', directoryRef: 'opaque/root' }];

test('account browsing reuses the root response and preserves distinct IDs even for shared references', () => {
  const location = sourceLocation(instance);
  const entries = [...roots, { ...roots[0]!, sourceId: 'special', name: '精选' }];
  expect(listingQuery({} as Api, location, [instance], original, entries).enabled).toBe(false);
  expect(rootListing(location, undefined)).toBeUndefined();
  expect(rootListing(location, [])?.entries).toEqual([]);
  const child = rootListing(location, entries)!.entries[1]!.location!;
  expect(child.ancestors.map(parent => parent.name)).toEqual([instance.name]);
  expect(sourceDirectory(child, entries, original)).toEqual(entries[1]);
  expect(rootListing(child, entries)).toBeUndefined();
  expect(listingQuery({} as Api, child, [instance], original, entries).enabled).toBe(true);
});

test('tree and browser completion retry a joined cold read once and keep unrelated snapshots warm', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const view = { instanceId: instance.id, operationId: 'first', scope: { kind: 'directory' as const, directoryRef: 'one' } };
  const source = (ref: string, id = instance.id) => ['library', 'source', id, instance.epoch, ref];
  const unaffected = [source('two'), source('one', 'other'), ['roots', instance.id], ['library', 'layout-default']];
  for (const key of [source('one'), ...unaffected]) client.setQueryData(key, 'published');
  let reads = 0;
  const observer = new QueryObserver(client, { queryKey: source('waiting'), initialData: 'previous', queryFn: async () => {
    if (++reads === 1) throw new ApiError(503, { error: 'refresh_pending', operationId: view.operationId });
    return 'updated';
  } });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await observer.refetch();
    await Promise.all([invalidateListings(client, view), invalidateListings(client, view)]);
    expect(reads).toBe(2);
    expect(observer.getCurrentResult().data).toBe('updated');
    expect(client.getQueryState(source('one'))?.isInvalidated).toBe(true);
    for (const key of unaffected) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    await invalidateListings(client, { ...view, scope: { kind: 'directory' } });
    expect(client.getQueryState(['library', 'layout-default'])?.isInvalidated).toBe(true);
  } finally { unsubscribe(); client.clear(); }
});

test('a nested source directory stays open when its draft alias is moved and renamed', () => {
  const anchor = layoutLocation(original, 'alias');
  const nested: MusicLocation = { name: '通勤', target: { kind: 'layout', nodeId: 'alias', directoryRef: 'opaque/child' }, ancestors: [...anchor.ancestors, anchor] };
  const moved = editNode(moveToFolder(original, 'alias', 'other'), 'alias', node => ({ ...node, name: '随身歌单' }));
  const current = currentLayoutLocation(moved, nested);
  expect(current.target).toEqual(nested.target);
  expect(current.ancestors.map(crumb => crumb.name)).toEqual(['播放器目录', '出门', '随身歌单']);
  expect(current.name).toBe('通勤');
  expect(currentLayoutLocation(editNode(moved, 'alias', () => null), current)).toEqual(exportedMusic);
});

test('unpublished groups list the draft children without a directory fetch', () => {
  expect(groupListing(original, layoutLocation(original, 'folder'))?.entries).toEqual([
    { name: '我的歌单', kind: 'directory', modifiedAt: '', location: layoutLocation(original, 'alias') }
  ]);
  expect(groupListing(original, layoutLocation(original, 'other'))?.entries).toEqual([]);
  expect(listingQuery({} as Api, layoutLocation(original, 'folder'), [instance], original, roots).enabled).toBe(false);
});

test('raw source and draft aliases share snapshot data while retaining their own breadcrumbs', async () => {
  let reads = 0;
  const api = { browseSourceDirectory: async (instanceId: string, ref: string) => {
    reads++; expect(instanceId).toBe(instance.id); expect(ref).toBe('opaque/root');
    return { entries: [{ name: '通勤', kind: 'directory' as const, modifiedAt: '', directoryRef: 'opaque/child' }], status: null };
  } } as unknown as Api;
  const raw: MusicLocation = { name: '来源中的歌单', target: { kind: 'source', instanceId: instance.id, directoryRef: 'opaque/root' }, ancestors: [sourceLocation(instance)] };
  const direct = listingQuery(api, raw, [instance], original, roots);
  const mapped = listingQuery(api, layoutLocation(original, 'alias'), [instance], original, roots);
  expect(mapped.queryKey).toEqual(direct.queryKey);
  const cached = await direct.queryFn({ signal: new AbortController().signal });
  expect(direct.select(cached).entries[0]?.location?.ancestors.map(crumb => crumb.name)).toEqual(['音乐账号', '来源中的歌单']);
  expect(mapped.select(cached).entries[0]?.location?.ancestors.map(crumb => crumb.name)).toEqual(['播放器目录', '常听', '我的歌单']);
  expect(reads).toBe(1);
});

test('an unresolved layout reference cannot accidentally browse the source account root', () => {
  const query = listingQuery({} as Api, layoutLocation(original, 'alias'), [instance], original, []);
  expect(query.enabled).toBe(false);
});

test('opening the organizer from a shortcut keeps the original source path separate from the player path', () => {
  const shortcut = layoutLocation(original, 'alias');
  const parent = sourcePerspective(instance, shortcut, original, roots);
  expect(parent.name).toBe('来源中的歌单');
  expect(parent.ancestors.map(item => item.name)).toEqual(['音乐账号']);
  const nested: MusicLocation = { name: '通勤', target: { kind: 'layout', nodeId: 'alias', directoryRef: 'opaque/list' },
    ancestors: [...shortcut.ancestors, shortcut] };
  const source = sourcePerspective(instance, nested, original, roots);
  expect(source.ancestors.map(item => item.name)).toEqual(['音乐账号', '来源中的歌单']);
  expect(source.target).toEqual({ kind: 'source', instanceId: instance.id, sourceId: 'playlists', directoryRef: 'opaque/list' });
  expect(sourcePerspective(instance, nested, original, [])).toEqual(sourceLocation(instance));
});

test('individual playlist references share source snapshots and keep the root identity through deep links', async () => {
  const rootLocation: MusicLocation = { name: '我的歌单', target: { kind: 'source', instanceId: instance.id, directoryRef: 'opaque/root', sourceId: 'playlists' }, ancestors: [sourceLocation(instance)] };
  const api = { browseSourceDirectory: async () => ({ entries: [{ kind: 'directory', name: '通勤', modifiedAt: '', directoryRef: 'opaque/child' }], status: null }) } as unknown as Api;
  const query = listingQuery(api, rootLocation, [instance], original, roots);
  const child = query.select(await query.queryFn({ signal: new AbortController().signal })).entries[0]!.location!;
  expect(sourceDirectory(rootLocation, roots, original)).toEqual(roots[0]);
  expect(sourceDirectory({ ...child, ancestors: [] }, roots, original)).toEqual({ sourceId: 'playlists', name: '通勤', directoryRef: 'opaque/child', nested: true });
  const playlist: LayoutNode = { ...alias, id: 'commute', name: '随身歌单', directoryRef: 'opaque/child' };
  const nodes = [playlist];
  const mapped = listingQuery(api, layoutLocation(nodes, playlist.id), [instance], nodes, roots);
  expect(mapped.queryKey).toEqual(listingQuery(api, child, [instance], original, roots).queryKey);
  expect(mapped.source?.directoryRef).toBe('opaque/child');
  expect(sourceDirectory(layoutLocation(nodes, playlist.id), roots, nodes)).toEqual({ sourceId: 'playlists', name: '随身歌单', directoryRef: 'opaque/child', nested: true });
  expect(listingQuery(api, layoutLocation(nodes, playlist.id), [instance], nodes, []).enabled).toBe(false);
});
