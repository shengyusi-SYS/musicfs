import { t } from '../i18n';
import { useRef, useState } from 'react';
import { Button, Input, Modal, Radio, TreeSelect, Typography } from 'antd';
import { CheckOutlined, CloseOutlined, FolderOutlined, FolderAddOutlined } from '@ant-design/icons';
import type { LayoutNode } from '../../contracts/management';
import { folderOptions } from '../pages/layout-draft';

export function RenameNode({ name, commit, cancel }: { name: string; commit: (name: string) => void; cancel: () => void }) {
  const [value, setValue] = useState(name); const valid = !!value.trim();
  const finished = useRef(false);
  function finish(abort = false) {
    if (finished.current) return;
    finished.current = true;
    if (abort || !valid) cancel(); else commit(value.trim());
  }
  return <span className="layout-rename" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
    <Input aria-label={t("目录名称")} autoFocus defaultValue={name} maxLength={500} onFocus={event => { event.stopPropagation(); event.target.select(); }} onChange={event => setValue(event.target.value)}
      onBlur={() => finish()} onKeyDown={event => { if (event.key === 'Enter' && valid) finish(); if (event.key === 'Escape') finish(true); }} />
    <Button type="text" size="small" icon={<CheckOutlined aria-hidden="true" />} aria-label={t("确认名称")} disabled={!valid} onMouseDown={event => event.preventDefault()} onClick={() => finish()} />
    <Button type="text" size="small" icon={<CloseOutlined aria-hidden="true" />} aria-label={t("取消改名")} onMouseDown={event => event.preventDefault()} onClick={() => finish(true)} />
  </span>;
}
function FolderPicker({ nodes, exclude, value, select }: {
  nodes: LayoutNode[]; exclude?: string; value: string; select(id: string): void;
}) {
  const folders = folderOptions(nodes, exclude);
  const root = { value: '', title: t("全部音乐"), children: folders };
  function flatten(items: typeof folders, level: number): { title: string; value: string; level: number }[] {
    return items.flatMap(item => [{ title: item.title, value: item.value, level }, ...flatten(item.children ?? [], level + 1)]);
  }
  const choices = flatten([root], 0);
  return <div className="field-block"><span>{t("目标文件夹")}</span>
    {choices.length <= 8 ? <Radio.Group className="folder-picker" aria-label={t("目标文件夹")} value={value} onChange={event => select(event.target.value)}>
      {choices.map(item => <Radio key={item.value} value={item.value} style={{ paddingInlineStart: 12 + item.level * 16 }}>
        <FolderOutlined /> {item.title}
      </Radio>)}
    </Radio.Group> : <TreeSelect aria-label={t("目标文件夹")} value={value} onChange={select} treeDefaultExpandAll showSearch treeNodeFilterProp="title" treeData={[root]} />}
  </div>;
}

export function MoveFolder({ name, current, nodes, exclude, close, move }: { name: string; current: string | null; nodes: LayoutNode[]; exclude: string; close: () => void; move: (id: string | null) => void }) {
  const [destination, setDestination] = useState(current ?? '');
  return <Modal title={t('移动「{{name}}」', { name })} open onCancel={close} okText={t("移动")} cancelText={t("取消")} okButtonProps={{ disabled: destination === (current ?? '') }} onOk={() => move(destination || null)}>
    <FolderPicker nodes={nodes} exclude={exclude} value={destination} select={setDestination} />
  </Modal>;
}

export function AddToFolder({ nodes, initial, names, close, add }: { nodes: LayoutNode[]; initial: string | null; names: string[]; close(): void; add(parentId: string | null, folderName?: string): void }) {
  const [destination, setDestination] = useState(initial ?? '');
  const [creating, setCreating] = useState(false); const [folderName, setFolderName] = useState('');
  const valid = !creating || !!folderName.trim();
  function submit() { if (valid) add(destination || null, creating ? folderName.trim() : undefined); }
  return <Modal title={t("添加到播放器目录")} open onCancel={close} okText={t('添加 {{count, number}} 项', { count: names.length })} cancelText={t("取消")} okButtonProps={{ disabled: !valid }} onOk={submit}>
    <Typography.Paragraph ellipsis={{ rows: 2, tooltip: names.join('、') }} type="secondary">{names.join('、')}</Typography.Paragraph>
    <FolderPicker nodes={nodes} value={destination} select={setDestination} />
    {creating ? <div className="field-block"><label htmlFor="music-add-folder">{t("新文件夹名称")}</label><div className="music-add-folder">
      <Input id="music-add-folder" autoFocus value={folderName} maxLength={500} onChange={event => setFolderName(event.target.value)} onPressEnter={submit} />
      <Button type="text" aria-label={t("取消新建文件夹")} icon={<CloseOutlined />} onClick={() => setCreating(false)} />
    </div></div> : <Button type="link" icon={<FolderAddOutlined />} onClick={() => setCreating(true)}>{t("新建文件夹")}</Button>}
  </Modal>;
}
