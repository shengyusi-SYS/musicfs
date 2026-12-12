import { useState, type ReactNode } from 'react';
import { FolderOutlined, ApiOutlined } from '@ant-design/icons';
import { Segmented, Splitter } from 'antd';
import { t } from '../i18n';
import './music-panes.css';

const widthKey = 'musicfs.library.organize.split';

// Keep both panes mounted when a narrow screen shows one at a time.
export function MusicPanes({ source, player, active, select, destination }: {
  source: ReactNode; player: ReactNode; active: 'source' | 'player'; select(value: 'source' | 'player'): void; destination: string;
}) {
  const [initial] = useState(() => Math.max(38, Math.min(64, Number(localStorage.getItem(widthKey)) || 55)));
  return <div className={'organize-panes show-' + active}>
    <Segmented block className="organize-tabs" aria-label={t("整理目录")} options={[
      { value: 'source', icon: <ApiOutlined />, label: t("音乐来源") }, { value: 'player', icon: <FolderOutlined />, label: destination, title: destination }
    ]} value={active} onChange={select} />
    <Splitter className="organize-splitter" lazy onResizeEnd={sizes => {
      const [left, right] = sizes;
      if (left && right) localStorage.setItem(widthKey, String(100 * left / (left + right)));
    }}>
      <Splitter.Panel min="38%" max="64%" defaultSize={initial + '%'}>{source}</Splitter.Panel>
      <Splitter.Panel>{player}</Splitter.Panel>
    </Splitter>
  </div>;
}
