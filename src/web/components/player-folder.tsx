import { useState } from 'react';
import { Button, Empty, Input } from 'antd';
import { FolderAddOutlined, FolderFilled, HolderOutlined, LinkOutlined, SearchOutlined } from '@ant-design/icons';
import type { LayoutNode, SourceInstance } from '../../contracts/management';
import { t } from '../i18n';
import { canMove, findNode, locateNode } from '../pages/layout-draft';
import { layoutLocation, type MusicLocation } from './music-navigation';
import { MusicDropTarget } from './music-drag';
import { LibraryPath } from './library-toolbar';
import type { LayoutActions } from './use-layout-actions';

export function PlayerFolder({ nodes, instances, parentId, open, actions, disabled }: {
  nodes: LayoutNode[]; instances: SourceInstance[]; parentId: string | null; open(next: MusicLocation): void; actions: LayoutActions; disabled: boolean;
}) {
  const [filter, setFilter] = useState('');
  const location = layoutLocation(nodes, parentId ?? '');
  const folder = parentId && findNode(nodes, parentId);
  const items = folder && folder.kind === 'group' ? folder.children : nodes;
  const query = filter.trim().toLocaleLowerCase();
  const shown = items.filter(item => item.name.toLocaleLowerCase().includes(query));
  function row(node: LayoutNode) {
    const group = node.kind === 'group';
    const origin = node.kind === 'source' && instances.find(account => account.id === node.instanceId);
    const content = <span className="player-item">
      <HolderOutlined aria-hidden className="handle" />
      <button className="music-folder-link" onClick={() => open(layoutLocation(nodes, node.id))}>
        {group ? <FolderFilled /> : <LinkOutlined />}
        <span>{node.name}{origin && <small>{origin.name}</small>}</span>
      </button>
      {group && <span className="group-count">{node.children.length}</span>}
      {actions.button(node)}
    </span>;
    return actions.item(node, content, { reorder: !query });
  }
  return <section className="player-folder" aria-label={t("目标文件夹")}>
    <div className="player-folder-top">
      {location.ancestors.length ? <LibraryPath location={location} instances={instances} open={open} /> : <span className="library-context">{t("播放器目录")}</span>}
      <Button icon={<FolderAddOutlined aria-hidden />} disabled={disabled} onClick={() => actions.createFolder(parentId)}>{t("新建文件夹")}</Button>
    </div>
    <h2>{parentId ? location.name : t("全部音乐")}</h2>
    <div className="music-content-meta">{t('{{count, number}} 项', { count: items.length })}</div>
    <Input prefix={<SearchOutlined />} allowClear placeholder={t("筛选目标文件夹")} aria-label={t("筛选目标文件夹")} value={filter} onChange={event => setFilter(event.target.value)} />
    <div className="player-items">
      {shown.map(row)}
      {!shown.length && query && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("没有匹配的目录")} />}
      <MusicDropTarget disabled={disabled} name={location.name} folder root
        add={data => actions.add(data, parentId)} canMove={id => {
          const from = locateNode(nodes, id);
          return !!from && from.parentId !== parentId && (parentId === null || canMove(nodes, id, parentId, 'inside'));
        }} move={id => actions.move(id, parentId)}>
        <span className="player-drop-label">{t("拖到这里添加到当前文件夹")}</span>
      </MusicDropTarget>
    </div>
  </section>;
}
