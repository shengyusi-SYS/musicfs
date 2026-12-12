import { t, pluginName } from '../i18n';
import { Badge, Button, Descriptions, Dropdown, Empty, Skeleton, Typography } from 'antd';
import { AppstoreOutlined, MoreOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import type { Api } from '../api';
import { Failure } from '../components/feedback';
import { usePluginActions } from '../components/plugin-actions';
import './plugins.css';

export default function Plugins({ api, addSource }: { api: Api; addSource(pluginId: string): void }) {
  const actions = usePluginActions();
  const plugins = useQuery({ queryKey: ['plugins'], queryFn: ({ signal }) => api.plugins(signal) });
  const empty = plugins.isSuccess && !plugins.data.length;
  const install = <Button type="primary" disabled={actions.busy} icon={<UploadOutlined />} onClick={() => actions.install()}>{t("安装插件")}</Button>;

  return <div className="plugin-manager">
    {!empty && <div className="plugin-toolbar">{install}</div>}
    <Failure error={plugins.error} retry={() => void plugins.refetch()} />
    {plugins.isPending ? <Skeleton active /> : empty ? <section className="surface">
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("安装来源插件，开始连接音乐账号")}>{install}</Empty>
    </section> : !!plugins.data?.length && <section className="surface plugin-list">{plugins.data.map(plugin => {
      const { manifest, status } = plugin;
      const name = pluginName(manifest);
      const active = status === 'active';
      return <article className="plugin-item" key={manifest.id}>
        <div className="plugin-identity">
          <span className="plugin-icon"><AppstoreOutlined aria-hidden="true" /></span>
          <div>
            <Typography.Title level={2}>{name}</Typography.Title>
            <div className="plugin-meta"><span>v{manifest.version}</span>
              <Badge status={active ? 'success' : 'default'} text={active ? t("已安装") : t("插件已移除")} />
            </div>
          </div>
        </div>
        <div className="plugin-controls">{active ? <>
          <Button icon={<PlusOutlined />} disabled={actions.busy} onClick={() => addSource(manifest.id)}>{t("添加来源")}</Button>
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'update', label: t("更新插件"), disabled: actions.busy, onClick: () => actions.install({ target: plugin }) },
            { key: 'remove', label: t("移除插件"), danger: true, disabled: actions.busy, onClick: () => actions.remove(plugin) }
          ] }}><Button type="text" icon={<MoreOutlined />} aria-label={name + t("的更多操作")} /></Dropdown>
        </> : <Button icon={<UploadOutlined />} disabled={actions.busy} onClick={() => actions.install({ target: plugin })}>{t("重新安装")}</Button>}</div>
        <details><summary>{t("插件信息")}</summary>
          <Descriptions size="small" column={1} items={[
            { key: 'id', label: 'ID', children: manifest.id }, { key: 'api', label: t("接口版本"), children: manifest.apiRange },
            { key: 'hosts', label: t("运行环境"), children: [manifest.hosts.desktop && t("桌面"), manifest.hosts.worker && 'Worker'].filter(Boolean).join(' / ') }
          ]} />
        </details>
      </article>;
    })}</section>}
  </div>;
}
