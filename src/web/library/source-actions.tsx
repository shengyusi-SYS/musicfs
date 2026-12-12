import { lazy, Suspense, useEffect, useState } from 'react';
import { App, Button, Dropdown, Skeleton, Space } from 'antd';
import { MoreOutlined, SettingOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SourceInstance } from '../../contracts/management';
import type { Api } from '../api';
import { t } from '../i18n';
import { SourceEditor } from '../sources/source-editor';
import { MusicInspector } from './music-inspector';
import { exportedMusic, sourceLocation, type MusicLocation } from './music-navigation';
import type { MusicListing } from './music-listing';

const Authentication = lazy(() => import('../sources/authentication'));
type Panel = { kind: 'create'; pluginId?: string } | { kind: 'settings'; viewKey: string; instance: SourceInstance; directoryRef?: string | undefined; label: string }
  | { kind: 'login'; instance: SourceInstance; reauthorize: boolean };
export type SourceActions = ReturnType<typeof useSourceActions>;
export function useSourceActions({ api, viewKey, instances, initialPluginId, consumePlugin, showPlugins, open }: {
  api: Api; viewKey: string; instances: SourceInstance[]; initialPluginId: string | null; consumePlugin(): void; showPlugins(): void; open(location: MusicLocation): void;
}) {
  const client = useQueryClient();
  const { modal, message } = App.useApp();
  const [panel, setPanel] = useState<Panel | null>(null);
  useEffect(() => {
    if (initialPluginId) {
      setPanel({ kind: 'create', pluginId: initialPluginId });
      consumePlugin();
    }
  }, [initialPluginId]);
  useEffect(() => {
    if (panel?.kind === 'settings' && panel.viewKey !== viewKey) setPanel(null);
  }, [viewKey, panel]);
  const close = () => setPanel(null);
  const add = (pluginId?: string) => setPanel({ kind: 'create', ...(pluginId ? { pluginId } : {}) });
  const login = (instance: SourceInstance) => setPanel({ kind: 'login', instance, reauthorize: true });
  const remove = useMutation({ mutationFn: (id: string) => api.deleteInstance(id), onSuccess: async () => {
    open(exportedMusic);
    await Promise.all(['instances', 'library', 'layout', 'roots', 'update-rules'].map(key => client.invalidateQueries({ queryKey: [key] })));
    message.success(t("来源已删除"));
  } });
  const logout = useMutation({ mutationFn: (id: string) => api.logoutInstance(id), onSuccess: async (_value, id) => {
    const instance = instances.find(value => value.id === id);
    if (instance) open(sourceLocation(instance));
    // Evicting a watched listing here would immediately read the old account again.
    // Logout advances its epoch. Keep the old keys inert until their observers detach.
    await Promise.all([['roots', id], ['library', 'source', id], ['refresh-current', id]].map(queryKey => client.cancelQueries({ queryKey })));
    for (const key of ['authentication', 'authentication-poll', 'directory-status']) client.removeQueries({ queryKey: [key, id] });
    client.setQueryData(['refresh-current', id], null);
    await client.invalidateQueries({ queryKey: ['instances'] });
    message.success(t("已退出账号"));
  } });

  function controls(location: MusicLocation, source: NonNullable<MusicListing['source']>, authentication: boolean, metadata: { disabled: boolean; run(): void } | null) {
    const instance = instances.find(value => value.id === source.instanceId);
    if (!instance) return null;
    const sourceRoot = location.target.kind === 'source' && location.target.directoryRef === undefined;
    const items = [
      ...(metadata ? [{ key: 'metadata', label: t("重新获取音乐资料"), disabled: metadata.disabled, onClick: metadata.run }] : []),
      ...(authentication ? [{ key: 'login', label: t("登录账号"), onClick: () => login(instance) },
        { key: 'logout', label: t("退出账号"), disabled: logout.isPending, onClick: () => logout.mutate(instance.id) }] : []),
      ...(sourceRoot ? [{ key: 'delete', label: t("删除来源"), danger: true, disabled: remove.isPending, onClick: () => modal.confirm({
        title: t('删除「{{name}}」？', { name: instance.name }), content: t("删除此来源的配置与登录信息。"), okText: t("删除"),
        okButtonProps: { danger: true }, cancelText: t("取消"), onOk: () => remove.mutateAsync(instance.id)
      }) }] : [])
    ];
    return <Space><Button icon={<SettingOutlined aria-hidden />} onClick={() => setPanel({ kind: 'settings', viewKey, instance,
      directoryRef: source.directoryRef, label: sourceRoot ? instance.name : location.name })}>{t("设置")}</Button>
      {!!items.length && <Dropdown trigger={['click']} menu={{ items }}><Button icon={<MoreOutlined />} aria-label={t("当前内容的更多操作")} /></Dropdown>}
    </Space>;
  }
  const dialog = panel?.kind === 'create' ? <SourceEditor key={panel.pluginId ?? 'new'} api={api} initialPluginId={panel.pluginId ?? null} close={close}
    saved={(instance, authenticate) => {
      if (authenticate) setPanel({ kind: 'login', instance, reauthorize: false });
      else { close(); open(sourceLocation(instance)); }
    }} />
    : panel?.kind === 'settings' ? <MusicInspector key={panel.instance.id + ':' + panel.directoryRef} api={api} instance={panel.instance}
      directoryRef={panel.directoryRef} label={panel.label} close={close} showPlugins={() => { close(); showPlugins(); }} />
    : panel?.kind === 'login' ? <Suspense fallback={<Skeleton active />}><Authentication api={api} instance={panel.instance}
      needsReauthorization={panel.reauthorize} close={close} done={() => { open(sourceLocation(panel.instance)); close(); }} /></Suspense> : null;
  return { controls, dialog, login, add, error: remove.error ?? logout.error };
}
