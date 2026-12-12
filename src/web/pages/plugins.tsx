import { t, pluginName } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { Alert, App, Badge, Button, Descriptions, Dropdown, Empty, Skeleton, Typography } from 'antd';
import { AppstoreOutlined, MoreOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type Api } from '../api';
import { Failure } from '../components/feedback';
import './plugins.css';
import { PluginInstaller } from '../components/plugin-installer';
import type { PluginChange } from '../../contracts/plugin-changes';
import type { PluginInstallation } from '../../contracts/management';

const changeLabels: Record<PluginChange['status'], string> = { get queued() { return t("等待安装"); }, get preparing() { return t("正在准备"); }, get uploading() { return t("正在上传"); }, get deploying() { return t("正在发布"); }, get verifying() { return t("即将完成"); }, get migrating() { return t("正在更新来源数据"); }, get completed() { return t("已完成"); }, get failed() { return t("未完成"); } };

export default function Plugins({ api, addSource, startInstalling, addAfterInstall, consumeInstall }: { api: Api; addSource: (pluginId: string) => void; startInstalling: boolean; addAfterInstall: boolean; consumeInstall: () => void }) {
  const client = useQueryClient(); const { modal, message } = App.useApp();
  const plugins = useQuery({ queryKey: ['plugins'], queryFn: ({ signal }) => api.plugins(signal) });
  const [operationId, setOperationId] = useState(() => sessionStorage.getItem('musicfs.pluginChange'));
  const [changeError, setChangeError] = useState(''); const handled = useRef<string | null>(null);
  const [installing, setInstalling] = useState(startInstalling);
  const [continueAdding, setContinueAdding] = useState(startInstalling && addAfterInstall);
  useEffect(() => { if (startInstalling) consumeInstall(); }, []);
  const change = useQuery({ queryKey: ['plugin-change', operationId], enabled: !!operationId,
    queryFn: ({ signal }) => api.pluginChange(operationId!, signal),
    refetchInterval: query => query.state.data?.status === 'completed' || query.state.data?.status === 'failed' ? false : 1500 });
  async function invalidate() { await Promise.all(['plugins', 'instances', 'configuration', 'authentication', 'refresh-current', 'roots', 'library', 'directory-status'].map(key => client.invalidateQueries({ queryKey: [key] }))); }
  function follow(value: PluginChange, add = false) {
    setChangeError(''); sessionStorage.setItem('musicfs.pluginChange', value.operationId);
    if (add) sessionStorage.setItem('musicfs.pluginChange.addSource', value.operationId);
    else sessionStorage.removeItem('musicfs.pluginChange.addSource');
    setOperationId(value.operationId);
  }
  function clearOperation() { sessionStorage.removeItem('musicfs.pluginChange'); sessionStorage.removeItem('musicfs.pluginChange.addSource'); setOperationId(null); }
  useEffect(() => {
    if (change.error instanceof ApiError && change.error.status === 404) {
      clearOperation(); void invalidate();
    }
  }, [change.error]);
  useEffect(() => {
    const value = change.data;
    if (!value || value.status !== 'completed' && value.status !== 'failed' || handled.current === value.operationId) return;
    let active = true;
    void (async () => {
      if (value.status === 'completed') await invalidate();
      if (!active) return;
      handled.current = value.operationId;
      const add = value.kind === 'install' && sessionStorage.getItem('musicfs.pluginChange.addSource') === value.operationId;
      clearOperation();
      if (value.status === 'failed') setChangeError(value.error?.message ?? t("安装未完成，请重试"));
      else if (add) addSource(value.pluginId);
      else message.success(value.kind === 'remove' ? t("插件已移除") : t("插件已安装"));
    })();
    return () => { active = false; };
  }, [change.data]);
  async function installed(value: PluginInstallation | PluginChange) {
    setInstalling(false);
    if ('operationId' in value) follow(value, continueAdding);
    else { await invalidate(); if (continueAdding) addSource(value.manifest.id); else message.success(t('已安装 {{name}}', { name: pluginName(value.manifest) })); }
    setContinueAdding(false);
  }
  const remove = useMutation({ mutationFn: (id: string) => api.removePlugin(id), onSuccess: async value => {
    if (value) follow(value); else { await invalidate(); message.success(t("插件已移除")); }
  } });
  const busy = !!operationId || remove.isPending;
  function install() { setContinueAdding(false); setInstalling(true); }
  const empty = plugins.isSuccess && !plugins.data.length;
  const installButton = <Button type="primary" disabled={busy} icon={<UploadOutlined />} onClick={install}>{t("安装插件")}</Button>;
  return <div className="plugin-manager">
    {!empty && <div className="plugin-toolbar">{installButton}</div>}
    {operationId && <Alert className="feedback" type="info" showIcon title={change.data ? changeLabels[change.data.status] : t("正在查询安装进度")} />}
    {changeError && <Alert className="feedback" type="error" showIcon title={t(changeError)} closable onClose={() => setChangeError('')} />}
    <Failure error={change.error} retry={() => void change.refetch()} /><Failure error={plugins.error} retry={() => void plugins.refetch()} /><Failure error={remove.error} />
    {plugins.isPending ? <Skeleton active /> : empty ? <section className="surface">
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("安装来源插件，开始连接音乐账号")}>{installButton}</Empty>
    </section> : plugins.data?.map(({ manifest, status }) => {
      const name = pluginName(manifest);
      const active = status === 'active';
      return <article className="surface plugin-item" key={manifest.id}>
        <div className="plugin-identity">
          <span className="source-avatar"><AppstoreOutlined aria-hidden="true" /></span>
          <div>
            <Typography.Title level={2}>{name}</Typography.Title>
            <div className="plugin-meta"><code>v{manifest.version}</code>
              <Badge status={active ? 'success' : 'default'} text={active ? t("插件已安装") : t("插件已移除")} />
            </div>
          </div>
        </div>
        <div className="plugin-controls">{active ? <>
          <Button icon={<PlusOutlined />} disabled={busy} onClick={() => addSource(manifest.id)}>{t("添加来源")}</Button>
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'update', label: t("更新插件"), disabled: busy, onClick: install },
            { key: 'remove', label: t("移除插件"), danger: true, disabled: busy, onClick: () => modal.confirm({
              title: t('移除「{{name}}」？', { name }), content: t("相关来源将暂停读取，重新安装后可恢复。"),
              okText: t("移除"), okButtonProps: { danger: true }, cancelText: t("取消"), onOk: () => remove.mutateAsync(manifest.id)
            }) }
          ] }}><Button type="text" icon={<MoreOutlined />} aria-label={name + t("的更多操作")} /></Dropdown>
        </> : <Button icon={<UploadOutlined />} disabled={busy} onClick={install}>{t("重新安装")}</Button>}</div>
        <details><summary>{t("插件信息")}</summary>
          <Descriptions size="small" column={1} items={[
            { key: 'id', label: 'ID', children: manifest.id }, { key: 'api', label: t("接口版本"), children: manifest.apiRange },
            { key: 'hosts', label: t("运行环境"), children: [manifest.hosts.desktop && t("桌面"), manifest.hosts.worker && 'Worker'].filter(Boolean).join(' / ') }
          ]} />
        </details>
      </article>;
    })}
    {installing && <PluginInstaller api={api} close={() => { setInstalling(false); setContinueAdding(false); }} installed={installed} />}
  </div>;
}
