import { useState, type ReactElement } from 'react';
import { nanoid } from 'nanoid';
import { App, Button, Dropdown, type MenuProps } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, EditOutlined, FolderAddOutlined, MoreOutlined, SwapOutlined } from '@ant-design/icons';
import type { LayoutNode } from '../../contracts/management';
import { t } from '../i18n';
import { appendNodes, canMove, editNode, locateNode, moveNode, moveToFolder, type Placement } from '../pages/layout-draft';
import { layoutLocation, type MusicLocation } from './music-navigation';
import { AddToFolder, MoveFolder, NameFolder } from './music-layout-controls';
import { MusicDropTarget, MusicLayoutDrag, type SourceDrag } from './music-drag';
import type { LibraryLayout } from './use-library-layout';

type Dialog = { kind: 'rename' | 'move'; id: string } | { kind: 'create'; parent: string | null }
  | { kind: 'add'; data: SourceDrag; parent: string | null };
export type LayoutActions = ReturnType<typeof useLayoutActions>;

export function useLayoutActions(layout: LibraryLayout, current: MusicLocation, open: (location: MusicLocation) => void) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [reveal, setReveal] = useState<MusicLocation | null>(null);
  const { message } = App.useApp();
  const nodes = layout.nodes ?? [];
  const close = () => setDialog(null);
  const createFolder = (parent: string | null) => setDialog({ kind: 'create', parent });
  const rename = (node: LayoutNode) => setDialog({ kind: 'rename', id: node.id });
  const chooseFolder = (data: SourceDrag, parent: string | null) => setDialog({ kind: 'add', data, parent });

  function add(data: SourceDrag, parent: string | null, folderName?: string) {
    if (layout.disabled || parent && locateNode(nodes, parent)?.node.kind !== 'group') return;
    const additions = data.roots.map(root => ({ id: nanoid(), name: root.name, kind: 'source' as const, instanceId: data.instanceId,
      sourceId: root.sourceId, ...(root.nested ? { directoryRef: root.directoryRef } : {}) }));
    const folder = folderName ? { id: nanoid(), name: folderName, kind: 'group' as const, children: additions } : undefined;
    const next = appendNodes(nodes, parent, folder ? [folder] : additions);
    const destination = layoutLocation(next, folder?.id ?? parent ?? '');
    layout.change(next);
    setReveal(destination);
    data.onAdded?.();
    message.success({ key: 'add-music', content: t('已添加到「{{name}}」', { name: destination.name }) });
    close();
  }
  function move(id: string, target: string | null, placement: Placement = 'inside') {
    const next = placement === 'inside' ? moveToFolder(nodes, id, target) : moveNode(nodes, id, target!, placement);
    layout.change(next);
    const parent = locateNode(next, id)?.parentId;
    setReveal(layoutLocation(next, parent ?? ''));
    close();
  }
  function menu(node: LayoutNode): NonNullable<MenuProps['items']> {
    const found = locateNode(nodes, node.id);
    if (!found) return [];
    const { parentId, siblings, index } = found;
    return [
      ...(node.kind === 'group' ? [{ key: 'folder', label: t("新建子文件夹"), icon: <FolderAddOutlined />, onClick: () => createFolder(node.id) }] : []),
      { key: 'rename', label: t("重命名"), icon: <EditOutlined />, onClick: () => rename(node) },
      { key: 'move', label: t("移动到…"), icon: <SwapOutlined />, onClick: () => setDialog({ kind: 'move', id: node.id }) },
      { key: 'up', label: t("上移"), icon: <ArrowUpOutlined />, disabled: index === 0, onClick: () => move(node.id, siblings[index - 1]!.id, 'before') },
      { key: 'down', label: t("下移"), icon: <ArrowDownOutlined />, disabled: index === siblings.length - 1, onClick: () => move(node.id, siblings[index + 1]!.id, 'after') },
      { type: 'divider' },
      { key: 'remove', label: t("从播放器目录移除"), danger: true, icon: <DeleteOutlined />, onClick: () => {
        layout.change(editNode(nodes, node.id, () => null));
        if ([...current.ancestors, current].some(({ target }) => target.kind === 'layout' && target.nodeId === node.id)) open(layoutLocation(nodes, parentId ?? ''));
      } }
    ];
  }
  function context(node: LayoutNode, children: ReactElement) {
    return <NodeMenu items={() => menu(node)} disabled={layout.disabled}>{children}</NodeMenu>;
  }
  function item(node: LayoutNode, content: ReactElement, options: { expand?: (() => void) | undefined; reorder?: boolean } = {}) {
    return <MusicDropTarget key={node.id} disabled={layout.disabled} folder={node.kind === 'group'} name={node.name}
      expand={options.expand} add={data => add(data, node.id)}
      canMove={(id, placement) => (options.reorder !== false || placement === 'inside') && canMove(nodes, id, node.id, placement)}
      move={(id, placement) => move(id, node.id, placement)}>
      <MusicLayoutDrag data={layout.disabled ? undefined : { type: 'music-layout', nodeId: node.id, name: node.name }}>
        {context(node, content)}
      </MusicLayoutDrag>
    </MusicDropTarget>;
  }
  function button(node: LayoutNode) {
    return <span className="music-node-actions" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
      <NodeMenu items={() => menu(node)} disabled={layout.disabled} button>
        <Button size="small" type="text" className="music-node-menu" icon={<MoreOutlined />} aria-label={node.name + t("的操作")} />
      </NodeMenu>
    </span>;
  }
  const selected = dialog && 'id' in dialog ? locateNode(nodes, dialog.id) : undefined;
  const modal = dialog?.kind === 'add' ? <AddToFolder nodes={nodes} initial={dialog.parent} names={dialog.data.roots.map(root => root.name)}
    close={close} add={(parent, folderName) => add(dialog.data, parent, folderName)} />
    : dialog?.kind === 'create' ? <NameFolder close={close} commit={name => {
        const created = layout.createFolder(dialog.parent, name);
        if (created) setReveal(layoutLocation(appendNodes(nodes, dialog.parent, [created]), created.id));
        close();
      }} />
    : selected && dialog?.kind === 'rename' ? <NameFolder name={selected.node.name} close={close}
      commit={name => { layout.change(editNode(nodes, selected.node.id, item => ({ ...item, name }))); close(); }} />
    : selected && dialog?.kind === 'move' ? <MoveFolder name={selected.node.name} current={selected.parentId} nodes={nodes} exclude={selected.node.id}
      close={close} move={parent => move(selected.node.id, parent)} /> : null;
  return { modal, reveal, add, move, chooseFolder, createFolder, rename, item, button };
}

// Locate siblings only for the menu the user actually opened.
function NodeMenu({ items, children, disabled, button }: { items(): NonNullable<MenuProps['items']>; children: ReactElement; disabled: boolean; button?: boolean }) {
  const [visible, setVisible] = useState(false);
  return <Dropdown trigger={[button ? 'click' : 'contextMenu']} onOpenChange={setVisible} disabled={disabled} menu={{ items: visible ? items() : [] }}>
    {children}
  </Dropdown>;
}
