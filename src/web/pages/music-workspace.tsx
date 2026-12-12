import { Activity, useState } from 'react';
import { createPortal } from 'react-dom';
import { LRUCache } from 'lru-cache';
import { Alert, Button, Select, Skeleton } from 'antd';
import { ApiOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { LayoutNode, SourceInstance } from '../../contracts/management';
import type { Api } from '../api';
import { t } from '../i18n';
import { useSidebar } from '../components/app-frame';
import { Failure } from '../components/feedback';
import { LibraryPath, LibraryToolbar } from '../components/library-toolbar';
import { SourceWelcome } from '../components/source-editor';
import { MusicTree, useTreeState } from '../components/music-tree';
import { MusicPanes } from '../components/music-panes';
import { PlayerFolder } from '../components/player-folder';
import { sourceDrag } from '../components/music-drag';
import { MusicBrowser, type MusicBrowserView } from '../components/music-browser';
import { currentLayoutLocation, exportedMusic, layoutLocation, locationKey, sourceLocation, useMusicNavigation, type MusicLocation } from '../components/music-navigation';
import type { useLibrarySession, LibraryLayout } from '../components/use-library-layout';
import { useLayoutActions } from '../components/use-layout-actions';
import { useSourceActions } from '../components/source-actions';
import { usePluginActions } from '../components/plugin-actions';
import { layoutSource, rootsQuery, sourcePerspective, type SourceRoot } from '../components/music-listing';
import { locateNode } from './layout-draft';
import { SourceRootsFeedback } from '../components/source-roots-feedback';
import './music-workspace.css';

type Props = {
  api: Api; showPlugins(): void; showConnection(): void; initialPluginId: string | null; consumePlugin(): void;
  active: boolean; session: ReturnType<typeof useLibrarySession>;
};

export default function MusicWorkspace({ active, session: { instances, layout }, ...props }: Props) {
  return <Activity mode={active ? 'visible' : 'hidden'}>
    <div className="music-library">
      <Failure error={instances.error} retry={() => void instances.refetch()} />
      {instances.isLoading ? <Skeleton active /> : instances.data && <LibraryView {...props} instances={instances.data} layout={layout} />}
    </div>
  </Activity>;
}

function folderFor(nodes: LayoutNode[], location: MusicLocation) {
  const found = location.target.kind === 'layout' && locateNode(nodes, location.target.nodeId);
  return found ? found.node.kind === 'group' ? found.node.id : found.parentId : null;
}

function LibraryView({ api, showConnection, showPlugins, initialPluginId, consumePlugin, instances, layout }: Omit<Props, 'active' | 'session'> & {
  instances: SourceInstance[]; layout: LibraryLayout;
}) {
  const sidebar = useSidebar();
  const client = useQueryClient();
  const plugins = useQuery({ queryKey: ['plugins'], queryFn: ({ signal }) => api.plugins(signal) });
  const pluginActions = usePluginActions();
  const navigation = useMusicNavigation();
  const [views] = useState(() => new LRUCache<string, MusicBrowserView>({ max: 40 }));
  const [lastSource, setSource] = useState<MusicLocation>();
  const [lastFolder, setFolder] = useState<string | null>(null);
  const [pane, setPane] = useState<'source' | 'player'>('source');
  const nodes = layout.nodes ?? [];
  const current = currentLayoutLocation(nodes, navigation.location);
  const { organizing } = layout;
  const lastTarget = lastSource?.target;
  const source = lastTarget?.kind === 'source' && instances.some(item => item.id === lastTarget.instanceId) ? lastSource : undefined;
  const browser = organizing && instances[0] ? source ?? sourceLocation(instances[0]) : current;
  const accountId = browser.target.kind === 'source' ? browser.target.instanceId : layoutSource(nodes, browser)?.instanceId;
  const account = instances.find(instance => instance.id === accountId);
  const missing = account && plugins.isSuccess && !plugins.data.some(plugin => plugin.manifest.id === account.pluginId && plugin.status === 'active');
  const destination = organizing || current.target.kind !== 'layout' ? lastFolder && locateNode(nodes, lastFolder) ? lastFolder : null : folderFor(nodes, current);
  const target = layoutLocation(nodes, destination ?? '');

  function fromPlayer(next: MusicLocation) {
    const alias = layoutSource(nodes, next);
    if (!alias) return;
    const instance = instances.find(item => item.id === alias.instanceId);
    if (instance) return sourcePerspective(instance, next, nodes, client.getQueryData<SourceRoot[]>(rootsQuery(api, instance).queryKey));
  }
  function navigate(next: MusicLocation) {
    sidebar.close();
    const source = next.target.kind === 'source' ? next : organizing && fromPlayer(next);
    if (source) { setSource(source); setPane('source'); }
    else if (next.target.kind === 'layout') { setFolder(folderFor(nodes, next)); setPane('player'); }
    if (!organizing) navigation.open(next);
  }
  function organize() {
    if (current.target.kind === 'source') setSource(current);
    else if (account) setSource(fromPlayer(current));
    setFolder(destination); setPane('source');
    layout.beginOrganizing();
  }
  const actions = useLayoutActions(layout, organizing ? target : current, navigate);
  const sourceActions = useSourceActions({ api, instances, initialPluginId, consumePlugin, showPlugins, open: navigate });
  const selected = organizing && pane === 'player' ? target : browser;
  const tree = useTreeState(selected, actions.reveal, instances, nodes);
  const viewKey = JSON.stringify([account?.epoch, locationKey(browser)]);
  const listing = <MusicBrowser key={viewKey} viewKey={viewKey} api={api} instances={instances} location={browser} open={navigate}
    actions={sourceActions} nodes={nodes} views={views} layoutActions={actions} editingDisabled={layout.disabled}
    {...(organizing && { destination: target.name })} add={(instance, roots, onAdded) => {
      const data = sourceDrag(instance.id, roots, onAdded);
      if (organizing) actions.add(data, destination);
      else actions.chooseFolder(data, destination);
    }} />;
  return <>
    {!!instances.length && <>
      {sidebar.slot && createPortal(<MusicTree api={api} instances={instances} layout={layout} actions={actions} selected={selected}
        open={navigate} destination={destination} state={tree} addSource={() => { sidebar.close(); sourceActions.add(); }}
        reset={() => { layout.change(null); navigate(exportedMusic); }} />, sidebar.slot)}
      <LibraryToolbar location={current} instances={instances} open={navigate} layout={layout} connect={showConnection} organize={organize}
        finish={() => layout.finishOrganizing(() => navigation.open(target))} />
    </>}
    <Failure error={sourceActions.error} />
    <Failure error={layout.saveError} retry={() => layout.save()} />
    {current.target.kind === 'layout' && <SourceRootsFeedback api={api} error={layout.error} reload={layout.reload} instances={instances} login={sourceActions.login} />}
    {layout.conflicted && <Alert className="feedback" type="warning" showIcon title={t("目录已在其他窗口更新")}
      action={<Button onClick={layout.discard}>{t("载入最新目录")}</Button>} />}
    {missing && <Alert className="feedback" type="info" showIcon title={t("此来源需要安装插件")}
      action={<Button size="small" disabled={pluginActions.busy} onClick={() => pluginActions.install()}>{t("安装插件")}</Button>} />}
    {!instances.length ? <SourceWelcome api={api} select={sourceActions.add} />
      : organizing ? <MusicPanes active={pane} select={setPane} destination={destination ? target.name : t("播放器目录")}
        source={<div className="organize-source">
          <div className="organize-source-top">
            <Select aria-label={t("选择音乐来源")} value={accountId} options={instances.map(item => ({ label: item.name, value: item.id }))}
              onChange={id => navigate(sourceLocation(instances.find(item => item.id === id)!))} />
            {browser.ancestors.length > 0 && <LibraryPath sourcePicker location={browser} instances={instances} open={navigate} />}
          </div>{listing}
        </div>}
        player={<PlayerFolder key={destination ?? ''} nodes={nodes} instances={instances} parentId={destination} actions={actions} open={navigate} disabled={layout.disabled} />} />
      : layout.loading && current.target.kind === 'layout' ? <Skeleton className="music-list-loading" active />
      : current.target.kind === 'layout' && !layout.nodes && layout.error ? <div className="music-content source-fallback">
        <h2>{t("音乐来源")}</h2>
        <p>{t("可先浏览各个来源。播放器目录载入后即可整理。")}</p>
        {instances.map(item => <Button key={item.id} type="text" icon={<ApiOutlined />} onClick={() => navigate(sourceLocation(item))}>{item.name}</Button>)}
      </div> : listing}
    {actions.modal}{sourceActions.dialog}
  </>;
}
