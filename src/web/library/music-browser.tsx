import { t, currentLanguage } from '../i18n';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LRUCache } from 'lru-cache';
import type { GetRef } from 'antd';
import { Alert, Button, Dropdown, Tooltip, Empty, Input, Skeleton, Space, Table, Typography } from 'antd';
import { FolderAddOutlined, AppstoreOutlined, UnorderedListOutlined, SortAscendingOutlined, FolderFilled, LinkOutlined, HolderOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import type { LayoutNode, SourceInstance } from '../../contracts/management';
import type { Api } from '../api';
import { Failure } from '../components/feedback';
import { pendingRefreshId, RefreshProgress, usePersistentRefresh } from './refresh';
import { locationKey, type MusicEntry, type MusicLocation } from './music-navigation';
import { sourceDirectory, useMusicListing, type SourceDirectory } from './music-listing';
import { findNode } from './layout-draft';
import type { SourceActions } from './source-actions';
import type { LayoutActions } from './use-layout-actions';
import { matchesTrack, TrackFormat, TrackHeaders, TrackMode, TrackName } from './track-list';
import { MusicDragRow, MusicSourceDrag, sourceDrag } from './music-drag';

export type MusicBrowserView = { filter: string; selected: React.Key[]; page: number; scrollTop: number; sort?: string };
export function MusicBrowser({ api, instances, location, open, actions, nodes, views, viewKey, layoutActions, add, editingDisabled, destination }: {
  api: Api; instances: SourceInstance[]; location: MusicLocation; viewKey: string; open(location: MusicLocation): void;
  actions: SourceActions; destination?: string; nodes: LayoutNode[]; views: LRUCache<string, MusicBrowserView>; layoutActions: LayoutActions;
  add(instance: SourceInstance, roots: SourceDirectory[], onAdded?: () => void): void; editingDisabled: boolean;
}) {
  const [view, setView] = useState<MusicBrowserView>(() => views.get(viewKey) ?? { filter: '', selected: [], page: 1, scrollTop: 0 });
  const currentView = useRef(view); const table = useRef<GetRef<typeof Table>>(null);
  const { filter, selected } = view;
  function update(patch: Partial<MusicBrowserView>) {
    const next = { ...currentView.current, ...patch }; currentView.current = next; views.set(viewKey, next); setView(next);
  }
  const listing = useMusicListing(api, location, instances, nodes);
  useLayoutEffect(() => { if (!listing.isPending) table.current?.scrollTo({ top: currentView.current.scrollTop }); }, [listing.isPending, view.page, filter, view.sort]);
  const source = listing.source;
  const instance = instances.find(value => value.id === source?.instanceId);
  const configuration = useQuery({ queryKey: ['configuration', source?.pluginId], enabled: !!source?.pluginId, queryFn: ({ signal }) => api.configuration(source!.pluginId, signal) });
  const pending = pendingRefreshId(listing.error);
  const refresh = usePersistentRefresh(api, { instanceId: source?.instanceId, operationId: pending });
  const busy = refresh.active || refresh.starting || refresh.preparing;
  const reauthorize = instance && configuration.data?.authentication ? () => actions.login(instance) : undefined;
  const [grid, setGrid] = useState(() => localStorage.getItem('musicfs.folder-view') === 'grid');
  const folders = !!listing.data?.entries.length && listing.data.entries.every(entry => entry.kind === 'directory');
  const [filenames, setFilenames] = useState(() => localStorage.getItem('musicfs.track-view') === 'files');
  const tracks = listing.data?.entries.some(entry => entry.track);
  const details = !!tracks && !filenames;
  const search = tracks ? t("搜索歌名、歌手或专辑") : t("搜索当前目录");
  const language = currentLanguage();
  const entries = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    const matches = listing.data?.entries.filter(entry => matchesTrack(entry, query)) ?? [];
    if (view.sort && view.sort !== 'original') {
      const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
      matches.sort((a, b) => collator.compare(details ? a.track?.title ?? a.name : a.name, details ? b.track?.title ?? b.name : b.name) * (view.sort === 'desc' ? -1 : 1));
    }
    return matches;
  }, [listing.data, filter, language, view.sort, details]);
  const gridVisible = folders && grid && entries.length > 0;
  const switchLabel = grid ? t("列表视图") : t("网格视图");
  const layoutNode = location.target.kind === 'layout' && location.target.directoryRef === undefined ? findNode(nodes, location.target.nodeId) : undefined;
  const editableListing = location.target.kind === 'layout' && (location.target.nodeId === '' || layoutNode?.kind === 'group');
  const currentDirectory = location.target.kind === 'source' || location.target.kind === 'layout' && location.target.directoryRef !== undefined ? sourceDirectory(location, listing.roots, nodes) : undefined;
  function entryDirectory(entry: MusicEntry) { return entry.location ? sourceDirectory(entry.location, listing.roots, nodes) : undefined; }
  const selectingDirectories = !!instance && !!listing.data?.entries.some(entry => entry.kind === 'directory' && entryDirectory(entry));
  const selectedKeys = new Set(selected);
  const clearSelection = () => update({ selected: [] });
  const addLabel = destination ? t('添加到「{{name}}」', { name: destination }) : t("添加到播放器目录");
  const playerItem = (entry: MusicEntry) => {
    const target = entry.location?.target;
    return editableListing && target?.kind === 'layout' && target.directoryRef === undefined ? findNode(nodes, target.nodeId) : undefined;
  };
  function folderLink(entry: MusicEntry) {
    const node = playerItem(entry);
    const link = <button className="music-folder-link" onClick={() => open(entry.location!)}>
      {node?.kind === 'source' ? <LinkOutlined aria-hidden /> : <FolderFilled aria-hidden />}<span>{entry.name}</span>
    </button>;
    if (node) return layoutActions.item(node, link, { reorder: !filter && (!view.sort || view.sort === 'original') });
    const root = entryDirectory(entry);
    return root && instance && !editingDisabled ? <Dropdown trigger={['contextMenu']} menu={{ items: [
      { key: 'open', label: t("打开"), onClick: () => open(entry.location!) },
      { key: 'add', label: addLabel, onClick: () => add(instance, [root]) }
    ] }}>{link}</Dropdown> : link;
  }
  const selectedDirectories = !selected.length || !instance ? [] : listing.data?.entries.flatMap(entry => {
    const directory = entryDirectory(entry); return directory && selectedKeys.has(locationKey(entry.location!)) ? [directory] : [];
  }) ?? [];
  return <section className="music-content" aria-label={t("音乐内容")}>
    <header className="music-content-heading"><div><Typography.Title level={1}><MusicSourceDrag data={currentDirectory && instance && !editingDisabled ? sourceDrag(instance.id, [currentDirectory]) : undefined}>
        {currentDirectory && <HolderOutlined className="music-title-drag-handle" />}{location.target.kind === 'source' && location.target.directoryRef === undefined ? instance?.name ?? location.name : location.name}</MusicSourceDrag></Typography.Title>
      <div className="music-content-meta">{listing.data ? tracks && listing.data.entries.every(entry => entry.kind === 'file')
        ? t('{{count, number}} 首歌曲', { count: listing.data.entries.length }) : t('{{count, number}} 项', { count: listing.data.entries.length }) : listing.isPending ? t("正在载入") : ''}
        {listing.data?.status?.completedAt && t(" · 更新于 {{value0}}", { value0: new Date(listing.data.status.completedAt).toLocaleString(currentLanguage()) })}</div></div>
      <Space wrap>
        {editableListing && <Button icon={<FolderAddOutlined aria-hidden />} disabled={editingDisabled} onClick={() => layoutActions.createFolder(layoutNode?.kind === 'group' ? layoutNode.id : null)}>{t("新建文件夹")}</Button>}
        {layoutNode && layoutActions.button(layoutNode)}
        {currentDirectory && instance && !selectedDirectories.length && <Button icon={<PlusOutlined aria-hidden />} disabled={editingDisabled} onClick={() => add(instance, [currentDirectory])} title={addLabel}>{destination ? t("添加") : t("添加到…")}</Button>}
        {source && <>
        {(listing.data?.status?.pendingFileInfo ?? 0) > 0 && <Button disabled={busy} onClick={() => refresh.start({ kind: 'file-info', directoryRef: source.directoryRef! })}>{t("准备文件")}</Button>}
        <Button icon={<ReloadOutlined aria-hidden />} loading={busy} onClick={() => refresh.start(source.directoryRef === undefined ? { kind: 'instance' } : { kind: 'directory', directoryRef: source.directoryRef })}>{t("更新")}</Button>
        {actions.controls(location, source, !!configuration.data?.authentication, configuration.data?.metadataRefresh && source.directoryRef !== undefined && listing.data?.entries.some(entry => entry.kind === 'file')
          ? { disabled: busy, run: () => refresh.start({ kind: 'metadata', directoryRef: source.directoryRef! }) } : null)}
      </>}</Space>
    </header>
    <div className="music-content-feedback"><Failure error={pending ? null : listing.error} retry={() => void listing.refetch()} reauthorize={reauthorize} />
      <RefreshProgress operation={refresh} labels={configuration.data?.statistics} reload={() => pending ? void listing.refetch() : refresh.view && refresh.start(refresh.view.scope)} reauthorize={reauthorize} />
      {listing.data?.status?.error && !refresh.active && <Alert className="feedback" type="warning" showIcon title={t("上次更新未完成")} action={<Button size="small" onClick={() => refresh.start({ kind: 'directory', directoryRef: source!.directoryRef! })}>{t("重试")}</Button>} />}
    </div>
    <div className="music-list-toolbar"><Input prefix={<SearchOutlined />} placeholder={search} aria-label={search} allowClear value={filter} onChange={event => update({ filter: event.target.value, page: 1, scrollTop: 0 })} />
      {selectedDirectories.length > 0 && instance ? <Space className="selection-actions"><Button type="text" onClick={() => update({ selected: [] })}>{t("取消选择")}</Button><Button type="primary" disabled={editingDisabled} title={addLabel} onClick={() => add(instance, selectedDirectories, clearSelection)}>{destination ? t('添加 {{count, number}} 项', { count: selectedDirectories.length }) : t('添加 {{count, number}} 项到…', { count: selectedDirectories.length })}</Button></Space> : filter && <Typography.Text type="secondary">{t('{{count, number}} 项', { count: entries.length })}</Typography.Text>}
      <div className="view-tools">
        {tracks && <TrackMode files={filenames} change={show => {
          localStorage.setItem('musicfs.track-view', show ? 'files' : 'tracks'); setFilenames(show);
        }} />}
        <Dropdown trigger={['click']} menu={{ selectable: true, selectedKeys: [view.sort ?? 'original'],
          items: [{ key: 'original', label: t("原始顺序") }, { key: 'asc', label: t("名称升序") }, { key: 'desc', label: t("名称降序") }],
          onClick: ({ key }) => update({ sort: key, page: 1, scrollTop: 0 }) }}>
          <Button aria-label={t("按名称排序")} title={t("按名称排序")} type={view.sort && view.sort !== 'original' ? 'primary' : 'default'} icon={<SortAscendingOutlined />} />
        </Dropdown>
        {folders && <Tooltip title={switchLabel}><Button aria-label={switchLabel} icon={grid ? <UnorderedListOutlined /> : <AppstoreOutlined />} onClick={() => {
          localStorage.setItem('musicfs.folder-view', grid ? 'list' : 'grid'); setGrid(!grid); update({ scrollTop: 0 });
        }} /></Tooltip>}
      </div>
    </div>
    {listing.isPending ? <Skeleton className="music-list-loading" active paragraph={{ rows: 6 }} /> : listing.data && <Table<MusicEntry> ref={table} className={'music-file-table' + (gridVisible ? ' folder-grid' : '')} size="middle" dataSource={entries} components={{ body: { row: MusicDragRow } }}
      onScroll={event => { currentView.current = { ...currentView.current, scrollTop: event.currentTarget.scrollTop }; views.set(viewKey, currentView.current); }}
      onRow={entry => {
        const root = entryDirectory(entry); const chosen = !!entry.location && selectedKeys.has(locationKey(entry.location));
        return { className: '', dragData: !editingDisabled && instance && root ? sourceDrag(instance.id, chosen ? selectedDirectories : [root], chosen ? clearSelection : undefined) : undefined };
      }}
      {...(selectingDirectories ? { rowSelection: { selectedRowKeys: selected, preserveSelectedRowKeys: true, onChange: keys => update({ selected: keys }), getCheckboxProps: (entry: MusicEntry) => ({ disabled: editingDisabled || !entryDirectory(entry), 'aria-label': t("选择") + entry.name }) } } : {})}
      rowKey={entry => entry.location ? locationKey(entry.location) : entry.name} scroll={{ y: '100%' }} pagination={{ current: view.page, onChange: page => update({ page, scrollTop: 0 }), pageSize: 50, hideOnSinglePage: true, showSizeChanger: false, simple: true }}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filter ? t("没有匹配的名称") : t("此目录为空")}>
      </Empty> }} columns={[
        { title: gridVisible ? t("全选本页") : details ? <TrackHeaders /> : t("名称"), key: 'name', render: (_value, entry) => entry.location
          ? folderLink(entry)
          : <TrackName entry={entry} details={details} /> },
        ...(!folders ? [{ title: t("格式"), key: 'format', width: 88, render: (_: unknown, entry: MusicEntry) => <TrackFormat entry={entry} /> }] : []),
        ...(selectingDirectories && instance && !selectedDirectories.length ? [{ title: '', key: 'add', width: 52, render: (_: unknown, entry: MusicEntry) => {
          const root = entryDirectory(entry);
          return root && <Tooltip title={addLabel}><Button type="text" className="folder-add" aria-label={t('添加「{{name}}」', { name: entry.name })} icon={<PlusOutlined aria-hidden />}
            disabled={editingDisabled} onClick={() => add(instance, [root])} /></Tooltip>;
        } }] : []),
        ...(editableListing ? [{ title: '', key: 'actions', width: 48, render: (_value: unknown, entry: MusicEntry) => {
          const node = playerItem(entry);
          return node ? layoutActions.button(node) : null;
        } }] : []),

      ]} />}
  </section>;
}
