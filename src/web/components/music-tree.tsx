import { useEffect, useState, type ReactNode } from 'react';
import { Button, Dropdown, Input, Tree, Tooltip } from 'antd';
import { ApiOutlined, FolderAddOutlined, FolderOutlined, LinkOutlined, LoadingOutlined, MoreOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useQueries } from '@tanstack/react-query';
import type { LayoutNode, SourceInstance } from '../../contracts/management';
import type { Api } from '../api';
import { t } from '../i18n';
import { pendingRefreshId, usePersistentRefresh } from './refresh';
import { childLayoutLocation, exportedMusic, locationKey, sourceLocation, type MusicLocation } from './music-navigation';
import { listingQuery, layoutSource, rootsQuery, rootListing, sourceDirectory, type SourceRoot } from './music-listing';
import { locateNode } from '../pages/layout-draft';
import type { LibraryLayout } from './use-library-layout';
import type { LayoutActions } from './use-layout-actions';
import { MusicDropTarget, MusicSourceDrag, sourceDrag } from './music-drag';
import './music-tree.css';

type Branch = { key: string; title: ReactNode; icon?: ReactNode; location?: MusicLocation; children?: Branch[]; isLeaf?: boolean; selectable?: boolean };
type TreeState = ReturnType<typeof useTreeState>;

// Keep state outside the portal so collapsing the sidebar or closing the phone drawer preserves it.
export function useTreeState(selected: MusicLocation, reveal: MusicLocation | null, instances: SourceInstance[], nodes: LayoutNode[]) {
  function generation(item: MusicLocation) {
    const id = item.target.kind === 'source' ? item.target.instanceId : layoutSource(nodes, item)?.instanceId;
    return id ? instances.find(instance => instance.id === id)?.epoch : undefined;
  }
  const [branches, setBranches] = useState(() => [{ item: exportedMusic, epoch: generation(exportedMusic) }]);
  // Opaque refs and expanded playlists belong to the account that supplied them.
  const expanded = branches.filter(branch => branch.epoch === generation(branch.item)).map(branch => branch.item);
  const [filter, setFilter] = useState('');
  function expand(location: MusicLocation) {
    const trail = [...location.ancestors.map((crumb, i) => ({ ...crumb, ancestors: location.ancestors.slice(0, i) })), location];
    setBranches(previous => [...new Map([...previous, ...trail.map(item => ({ item, epoch: generation(item) }))]
      .map(branch => [locationKey(branch.item), branch])).values()]);
  }
  useEffect(() => {
    if (selected.target.kind !== 'export') expand(selected);
  }, [locationKey(selected), selected.ancestors.map(locationKey).join('|'), generation(selected)]);
  useEffect(() => { if (reveal) { setFilter(''); expand(reveal); } }, [reveal]);
  return { expanded, filter, setFilter, expand, toggle(location: MusicLocation, open: boolean) {
    if (open) expand(location);
    else setBranches(current => current.filter(({ item }) => locationKey(item) !== locationKey(location)));
  } };
}

function useTreeListings(api: Api, instances: SourceInstance[], nodes: LayoutNode[], expanded: MusicLocation[]) {
  const keys = new Set(expanded.map(locationKey));
  const active = expanded.filter(item => item.ancestors.every(parent => keys.has(locationKey(parent))));
  const accountOf = (item: MusicLocation) => item.target.kind === 'source' ? item.target.instanceId : layoutSource(nodes, item)?.instanceId;
  const ids = new Set(active.map(accountOf).filter(Boolean));
  const accounts = instances.filter(item => ids.has(item.id));
  const roots = useQueries({ queries: accounts.map(item => rootsQuery(api, item)) });
  const rootById = new Map(accounts.map((item, i) => [item.id, roots[i]!]));
  const rootsFor = (item: MusicLocation) => rootById.get(accountOf(item) ?? '');

  // Several aliases can resolve to one source directory. Fetch once, then project each path independently.
  const lookups = new Map<string, ReturnType<typeof listingQuery>>();
  for (const item of active) {
    const account = rootsFor(item);
    if (!account || item.target.kind === 'source' && item.target.directoryRef === undefined) continue;
    const query = listingQuery(api, item, instances, nodes, account.data);
    if (query.enabled) lookups.set(locationKey(item), query);
  }
  const unique = new Map([...lookups.values()].map(query => [JSON.stringify(query.queryKey), { queryKey: query.queryKey, queryFn: query.queryFn }]));
  const pages = useQueries({ queries: [...unique.values()] });
  const results = new Map([...unique.keys()].map((key, i) => [key, pages[i]!]));
  function listing(item: MusicLocation) {
    const account = rootsFor(item);
    const query = lookups.get(locationKey(item));
    const page = query && results.get(JSON.stringify(query.queryKey));
    const data = rootListing(item, account?.data) ?? (page?.data && query?.select({
      ...page.data, entries: page.data.entries.filter(entry => entry.kind === 'directory')
    }));
    const pending = pendingRefreshId(account?.error ?? page?.error);
    const error = account?.isError || page?.isError || (account?.isSuccess && !data && !page && keys.has(locationKey(item)));
    return { data, pending, loading: account?.isFetching || page?.isFetching, error, retry: () => void (account?.isError || !page ? account : page)?.refetch() };
  }
  return { keys, listing, accountOf, rootsFor };
}

function PendingBranch({ api, operationId, retry }: { api: Api; operationId: string; retry(): void }) {
  const progress = usePersistentRefresh(api, { operationId });
  return progress.active || progress.preparing && !progress.error ? t("加载中…")
    : <Button size="small" type="text" icon={<ReloadOutlined />} onClick={retry}>{t("重新加载")}</Button>;
}

type TreeProps = {
  api: Api; instances: SourceInstance[]; selected: MusicLocation; destination: string | null; open(location: MusicLocation): void;
  layout: LibraryLayout; actions: LayoutActions; state: TreeState; addSource(): void; reset(): void;
};

export function MusicTree({ api, instances, selected, destination, open, layout, actions, state, addSource, reset }: TreeProps) {
  const nodes = layout.nodes ?? [];
  const { expanded, expand, filter, setFilter } = state;
  const { keys, listing, accountOf, rootsFor } = useTreeListings(api, instances, nodes, expanded);
  const needle = filter.trim().toLocaleLowerCase();

  function sourceTitle(item: MusicLocation, roots: SourceRoot[] | undefined) {
    const id = accountOf(item);
    const root = sourceDirectory(item, roots, nodes);
    const data = id && root && !layout.disabled ? sourceDrag(id, [root]) : undefined;
    const label = <span className="music-tree-name" title={item.name}>{item.name}</span>;
    return data ? <MusicSourceDrag data={data}><Dropdown trigger={['contextMenu']} menu={{ items: [
      { key: 'open', label: t("打开"), onClick: () => open(item) },
      { key: 'add', label: t("添加到播放器目录"), icon: <PlusOutlined />, onClick: () => layout.organizing ? actions.add(data, destination) : actions.chooseFolder(data, destination) }
    ] }}>{label}</Dropdown></MusicSourceDrag> : label;
  }
  function remote(item: MusicLocation, parents = new Set<string>()): Branch {
    const key = locationKey(item);
    if (parents.has(key)) return { key: key + ':link', location: item, title: item.name, isLeaf: true };
    const value = listing(item);
    const children: Branch[] = value.data?.entries.flatMap(entry => entry.location ? [remote(entry.location, new Set([...parents, key]))] : []) ?? [];
    if (keys.has(key) && !value.data) children.push({ key: key + ':loading', selectable: false, isLeaf: true,
      title: value.pending ? <PendingBranch api={api} operationId={value.pending} retry={value.retry} /> : value.error ? <Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => { open(item); value.retry(); }}>{t("重新加载")}</Button> : t("加载中…") });
    return { key, location: item, title: sourceTitle(item, rootsFor(item)?.data), children, isLeaf: !!value.data && !children.length,
      icon: value.loading ? <LoadingOutlined /> : item.target.kind === 'source' && item.target.directoryRef === undefined ? <ApiOutlined /> : <FolderOutlined /> };
  }
  function player(node: LayoutNode, parent: MusicLocation): Branch {
    const item = childLayoutLocation(parent, node);
    const key = locationKey(item);
    const visible = !!needle || keys.has(key);
    const result = node.kind === 'source' ? { ...(keys.has(key) ? remote(item) : { key, location: item, isLeaf: false }), icon: <LinkOutlined /> }
      : { key, location: item, icon: <FolderOutlined />, isLeaf: !node.children.length, children: visible ? node.children.map(child => player(child, item)) : [] };
    const row = <span className="music-tree-row"><span className="music-tree-name" title={node.name}
      onDoubleClick={event => { event.stopPropagation(); if (!layout.disabled) actions.rename(node); }}>{node.name}</span>{actions.button(node)}</span>;
    return { ...result, title: actions.item(node, row, {
      expand: node.kind === 'group' && !keys.has(key) ? () => expand(item) : undefined, reorder: !needle
    }) };
  }
  const root: Branch = { key: locationKey(exportedMusic), location: exportedMusic, title: <MusicDropTarget disabled={layout.disabled} name={t("播放器目录")} folder root
    expand={!keys.has(locationKey(exportedMusic)) ? () => expand(exportedMusic) : undefined}
    add={data => actions.add(data, null)} canMove={id => !!locateNode(nodes, id)?.parentId} move={id => actions.move(id, null)}>{t("全部音乐")}</MusicDropTarget>,
    icon: layout.loading ? <LoadingOutlined /> : <FolderOutlined />, children: nodes.map(node => player(node, exportedMusic)) };

  function tree(items: Branch[], label: string) {
    const expandedKeys = new Set(keys);
    function match(item: Branch): Branch[] {
      if (!needle || item.location?.name.toLocaleLowerCase().includes(needle)) return [item];
      const children = item.children?.flatMap(match);
      if (!children?.length) return [];
      expandedKeys.add(item.key);
      return [{ ...item, children }];
    }
    const data = items.flatMap(match);
    return data.length ? <Tree<Branch> className="music-tree" aria-label={label} showIcon blockNode treeData={data} selectedKeys={[locationKey(selected)]}
      expandedKeys={[...expandedKeys]} autoExpandParent={false}
      onSelect={(_keys, info) => { if (info.node.location) open(info.node.location); }}
      onExpand={(_keys, info) => { if (info.node.location) state.toggle(info.node.location, info.expanded); }} />
      : <span className="tree-empty">{t("没有匹配的目录")}</span>;
  }
  return <div className="library-places">
    <Input className="music-tree-filter" prefix={<SearchOutlined />} placeholder={t("筛选目录")} aria-label={t("筛选目录")}
      allowClear value={filter} onChange={event => setFilter(event.target.value)} />
    <div className="music-tree-scroll">
      <section className="music-tree-layout">
        <header className="music-pane-heading"><h2>{t("播放器目录")}</h2>
          <Tooltip title={t("新建文件夹")}><Button type="text" size="small" icon={<FolderAddOutlined />} aria-label={t("新建播放器文件夹")}
            disabled={layout.disabled} onClick={() => actions.createFolder(destination)} /></Tooltip>
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'automatic', label: t("恢复按来源自动排列"), disabled: layout.automatic || layout.disabled, onClick: reset },
            ...(layout.dirty && !layout.organizing ? [{ key: 'discard', label: t("放弃修改"), disabled: layout.saving, onClick: layout.discard }] : [])
          ] }}><Button type="text" size="small" aria-label={t("播放器目录选项")} icon={<MoreOutlined />} /></Dropdown>
        </header>
        {tree([root], t("播放器目录树"))}
      </section>
      <section className="music-tree-sources">
        <header className="music-pane-heading"><h2>{t("音乐来源")}</h2>
          <Button type="text" size="small" icon={<PlusOutlined aria-hidden />} onClick={addSource}>{t("添加来源")}</Button>
        </header>
        {tree(instances.map(item => remote(sourceLocation(item))), t("来源目录树"))}
      </section>
    </div>
  </div>;
}
