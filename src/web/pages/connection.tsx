import './connection.css';
import type { Api } from '../api';
import { DavConnection } from '../devices/dav-connection';
import Mounts from '../devices/mounts';

export default function Connection({ api, desktop, focusDav }: { api: Api; desktop: boolean; focusDav?: boolean }) {
  const player = <DavConnection api={api} desktop={desktop} />;
  const computer = desktop && <Mounts api={api} />;
  return <div className="device-connections">
    {focusDav ? player : computer}
    {focusDav ? computer : player}
  </div>;
}
