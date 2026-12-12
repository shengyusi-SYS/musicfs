import { Segmented } from 'antd';
import { SoundOutlined } from '@ant-design/icons';
import { t } from '../i18n';
import type { MusicEntry } from './music-navigation';

export function matchesTrack(entry: MusicEntry, query: string) {
  if (!query) return true;
  const { track } = entry;
  return [entry.name, track?.title, track?.artist, track?.album, track?.quality]
    .some(value => value?.toLocaleLowerCase().includes(query));
}

export function TrackMode({ files, change }: { files: boolean; change(files: boolean): void }) {
  return <Segmented className="track-mode" aria-label={t("显示方式")} value={files ? 'files' : 'tracks'} onChange={key => change(key === 'files')}
    options={[{ label: t("歌曲"), value: 'tracks' }, { label: t("文件名"), value: 'files' }]} />;
}

export function TrackName({ entry, details }: { entry: MusicEntry; details: boolean }) {
  const track = details && entry.track;
  if (!track) return <span className="music-file-name"><SoundOutlined /><span>{entry.name}</span></span>;
  return <div className="track-info" title={entry.name}>
    <span className="track-name">{track.title}<small>{track.artist}</small></span>
    <span className="track-artist">{track.artist}</span>
    <span className="track-album">{track.album}</span>
  </div>;
}

export function TrackFormat({ entry }: { entry: MusicEntry }) {
  if (entry.kind !== 'file') return null;
  const format = entry.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase();
  const quality = entry.track?.quality;
  return <span className="file-format">{format}{quality && quality.toUpperCase() !== format && <small>{quality}</small>}</span>;
}

export function TrackHeaders() {
  return <div className="track-info"><span>{t("歌名")}</span><span className="track-artist">{t("歌手")}</span><span className="track-album">{t("专辑")}</span></div>;
}
