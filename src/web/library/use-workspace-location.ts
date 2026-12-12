import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LayoutNode, SourceInstance } from '../../contracts/management';
import type { Api } from '../api';
import { currentLayoutLocation, layoutLocation, locationKey, sourceLocation, useMusicNavigation, type MusicLocation } from './music-navigation';
import { layoutSource, rootsQuery, sourcePerspective } from './music-listing';
import { locateNode } from './layout-draft';
import type { LibraryLayout } from './use-library-layout';

function folderFor(nodes: LayoutNode[], location: MusicLocation) {
  const found = location.target.kind === 'layout' && locateNode(nodes, location.target.nodeId);
  return found ? found.node.kind === 'group' ? found.node.id : found.parentId : null;
}

/** Browsing owns the URL. Organizing keeps an independent source and destination until Done. */
export function useWorkspaceLocation(api: Api, instances: SourceInstance[], layout: LibraryLayout, closeSidebar: () => void) {
  const navigation = useMusicNavigation();
  const [lastSource, setSource] = useState<MusicLocation>();
  const [lastFolder, setFolder] = useState<string | null>(null);
  const [pane, setPane] = useState<'source' | 'player'>('source');
  const { organizing } = layout;
  const nodes = layout.nodes ?? [];
  const current = currentLayoutLocation(nodes, navigation.location);
  const last = organizing && lastSource ? lastSource : undefined;
  const alias = last && layoutSource(nodes, last);
  const origin = alias && instances.find(item => item.id === alias.instanceId);
  // Keep the shortcut as the intent while its account loads. A later click replaces the intent.
  const roots = useQuery(rootsQuery(api, origin));
  const lastTarget = last?.target;
  const source = lastTarget?.kind === 'source' && instances.some(item => item.id === lastTarget.instanceId)
    ? last : origin && last ? sourcePerspective(origin, last, nodes, roots.data) : undefined;
  const browser = organizing && instances[0] ? source ?? sourceLocation(instances[0]) : current;
  const accountId = browser.target.kind === 'source' ? browser.target.instanceId : layoutSource(nodes, browser)?.instanceId;
  const account = instances.find(instance => instance.id === accountId);
  const destination = organizing || current.target.kind !== 'layout'
    ? lastFolder && locateNode(nodes, lastFolder)?.node.kind === 'group' ? lastFolder : null
    : folderFor(nodes, current);
  const target = layoutLocation(nodes, destination ?? '');
  function navigate(next: MusicLocation) {
    closeSidebar();
    if (next.target.kind === 'source' || organizing && layoutSource(nodes, next)) { setSource(next); setPane('source'); }
    else if (next.target.kind === 'layout') { setFolder(folderFor(nodes, next)); setPane('player'); }
    if (!organizing) navigation.open(next);
  }
  function organize() {
    if (current.target.kind === 'source' || account) setSource(current);
    setFolder(destination); setPane('source');
    layout.beginOrganizing();
  }
  const selected = organizing && pane === 'player' ? target : browser;
  const viewKey = JSON.stringify([account?.epoch, locationKey(browser)]);
  const finish = () => layout.finishOrganizing(() => navigation.open(target));
  return { current, browser, target, selected, destination, pane, setPane, account, viewKey, navigate, organize, finish };
}
