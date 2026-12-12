import { useEffect, useState } from 'react';
import { Breadcrumb, Button, Tooltip } from 'antd';
import { ArrowUpOutlined, CheckOutlined, LinkOutlined, LoadingOutlined, PartitionOutlined, RedoOutlined, UndoOutlined } from '@ant-design/icons';
import type { SourceInstance } from '../../contracts/management';
import { t } from '../i18n';
import type { MusicLocation } from './music-navigation';
import type { LibraryLayout } from './use-library-layout';

type PathProps = { location: MusicLocation; open(next: MusicLocation): void; instances: SourceInstance[] };

export function LibraryPath({ location, open, instances, sourcePicker }: PathProps & { sourcePicker?: boolean }) {
  const parents = location.ancestors;
  function go(index: number) { open({ ...parents[index]!, ancestors: parents.slice(0, index) }); }
  const path = parents.map(({ target, name }, index) => {
    const label = target.kind === 'source' && !target.directoryRef ? instances.find(item => item.id === target.instanceId)?.name ?? name : name;
    return { title: <button className="text-button" title={label} onClick={() => go(index)}>{label}</button> };
  }).slice(sourcePicker && parents[0]?.target.kind === 'source' ? 1 : 0);
  return <div className="library-path">
    {parents.length > 0 && <Button type="text" title={t("返回上级")} aria-label={t("返回上级")} icon={<ArrowUpOutlined />} onClick={() => go(parents.length - 1)} />}
    {path.length ? <Breadcrumb items={path} /> : !sourcePicker && <span className="library-context">{location.target.kind === 'source' ? t("音乐来源") : t("音乐库")}</span>}
  </div>;
}

function HistoryControls({ layout }: { layout: LibraryLayout }) {
  const [recent, setRecent] = useState(false);
  const { history, organizing, saving, dirty, saved, locked } = layout;
  useEffect(() => {
    if (!saved) return;
    const remaining = saved + 3000 - Date.now();
    setRecent(remaining > 0);
    const timer = setTimeout(() => setRecent(false), Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [saved]);
  if (!organizing && !history.past.length && !history.future.length && !saving && !dirty) return null;
  return <div className="library-history">
    <span className="save-state" aria-live="polite">{!organizing && !layout.saveError && !layout.conflicted && (
      saving ? <><LoadingOutlined /> {t("保存中")}</> : dirty ? t("未保存的修改") : recent && <><CheckOutlined /> {t("已保存")}</>)}</span>
    <Tooltip title={t("撤销")}><Button type="text" icon={<UndoOutlined />} aria-label={t("撤销")} disabled={locked || !history.past.length} onClick={layout.undo} /></Tooltip>
    <Tooltip title={t("重做")}><Button type="text" icon={<RedoOutlined />} aria-label={t("重做")} disabled={locked || !history.future.length} onClick={layout.redo} /></Tooltip>
  </div>;
}

export function LibraryToolbar({ layout, organize, connect, finish, ...path }: PathProps & {
  layout: LibraryLayout; organize(): void; connect(): void; finish(): void;
}) {
  return <header className="music-workspace-toolbar">
    {layout.organizing ? <h1><PartitionOutlined />{t("整理目录")}</h1> : <LibraryPath {...path} />}
    <div className="music-toolbar-actions">
      <HistoryControls layout={layout} />
      {layout.organizing ? <>
        <Button type="text" disabled={layout.saving} onClick={layout.cancelOrganizing}>{t("取消")}</Button>
        <Button type="primary" icon={<CheckOutlined aria-hidden />} loading={layout.saving} disabled={layout.conflicted} onClick={finish}>{t("完成整理")}</Button>
      </> : <>
        <Button type="text" icon={<PartitionOutlined aria-hidden />} disabled={layout.disabled || layout.saving} onClick={organize}>{t("整理目录")}</Button>
        <Button type="primary" icon={<LinkOutlined aria-hidden />} disabled={layout.saving || layout.conflicted}
          onClick={() => layout.dirty ? layout.save(connect) : connect()}>{t("连接播放器")}</Button>
      </>}
    </div>
  </header>;
}
