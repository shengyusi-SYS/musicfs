import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { App, Button } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PluginInspection, PluginInstallation, SourceInstance } from '../../contracts/management';
import type { PluginChange } from '../../contracts/plugin-changes';
import { ApiError, type Api } from '../api';
import { currentLanguage, messageText, pluginName, t } from '../i18n';

const PluginInstaller = lazy(() => import('./plugin-installer'));
const operationKey = 'musicfs.pluginChange';
const continueKey = 'musicfs.pluginChange.addSource';

type InstallIntent = { addSource?: boolean; target?: PluginInstallation };
type Actions = {
  busy: boolean;
  installing: string | undefined;
  install(intent?: InstallIntent): void;
  installBundle(bundle: PluginInspection): void;
  remove(plugin: PluginInstallation): void;
};
const PluginContext = createContext<Actions | null>(null);
export function usePluginActions() {
  const actions = useContext(PluginContext);
  if (!actions) throw new Error('Missing PluginActions');
  return actions;
}

function progress(change: PluginChange | undefined) {
  switch (change?.status) {
    case 'queued': return change.kind === 'remove' ? t("正在移除插件") : t("等待安装");
    case 'preparing': return t("正在准备");
    case 'uploading': return t("正在上传");
    case 'deploying': return t("正在发布");
    case 'verifying': return t("即将完成");
    case 'migrating': return t("正在更新来源数据");
    default: return t("正在查询安装进度");
  }
}

/** A single observer survives route changes and resumes an interrupted first setup after reload. */
export function PluginActions({ api, addSource, children }: { api: Api; addSource(id: string): void; children: ReactNode }) {
  const client = useQueryClient();
  const { message, modal, notification } = App.useApp();
  const [intent, setIntent] = useState<InstallIntent | null>(null);
  const [operationId, setOperationId] = useState(() => sessionStorage.getItem(operationKey));
  const handled = useRef<string | null>(null);
  const change = useQuery({ queryKey: ['plugin-change', operationId], enabled: !!operationId,
    queryFn: ({ signal }) => api.pluginChange(operationId!, signal),
    refetchInterval: query => query.state.error || query.state.data?.status === 'completed' || query.state.data?.status === 'failed' ? false : 1500 });
  const language = currentLanguage();

  function invalidate(pluginId?: string) {
    if (pluginId) void client.invalidateQueries({ queryKey: ['configuration', pluginId] });
    const instances = client.getQueryData<SourceInstance[]>(['instances']) ?? [];
    const affected = instances.filter(instance => !pluginId || instance.pluginId === pluginId);
    if (affected.length) {
      for (const { id } of affected) {
        for (const key of ['authentication', 'refresh-current', 'roots', 'directory-status'])
          void client.invalidateQueries({ queryKey: [key, id] });
        void client.invalidateQueries({ queryKey: ['library', 'source', id] });
      }
      void client.invalidateQueries({ queryKey: ['instances'] });
      void client.invalidateQueries({ queryKey: ['library', 'layout-default'] });
      void client.invalidateQueries({ queryKey: ['library', 'directory'] });
    }
    return client.invalidateQueries({ queryKey: ['plugins'] });
  }
  function follow(value: PluginChange, adding = false) {
    sessionStorage.setItem(operationKey, value.operationId);
    if (adding) sessionStorage.setItem(continueKey, value.operationId);
    else sessionStorage.removeItem(continueKey);
    setOperationId(value.operationId);
  }
  function clear() {
    sessionStorage.removeItem(operationKey);
    sessionStorage.removeItem(continueKey);
    setOperationId(null);
  }
  useEffect(() => {
    if (!operationId) return;
    const value = change.data;
    if (change.error) {
      if (change.error instanceof ApiError && change.error.status === 404) {
        clear(); void invalidate(value?.pluginId);
        return;
      }
      notification.error({ key: operationKey, title: messageText(change.error), duration: 0, closable: false,
        actions: <Button size="small" onClick={() => void change.refetch()}>{t("重试")}</Button> });
      return () => notification.destroy(operationKey);
    }
    if (!value || value.status !== 'completed' && value.status !== 'failed') {
      message.loading({ key: operationKey, content: progress(value), duration: 0 });
      return () => message.destroy(operationKey);
    }
    if (handled.current === operationId) return;
    handled.current = operationId;
    const add = value.kind === 'install' && sessionStorage.getItem(continueKey) === operationId;
    clear();
    if (value.status === 'failed') {
      notification.error({ title: value.error ? messageText(value.error) : t("安装未完成，请重试") });
      return;
    }
    void invalidate(value.pluginId).then(() => {
      if (add) addSource(value.pluginId);
      else message.success(value.kind === 'remove' ? t("插件已移除") : t("插件已安装"));
    });
  }, [operationId, change.data?.status, change.error, change.errorUpdatedAt, language]);

  async function installed(value: PluginInstallation | PluginChange, adding: boolean) {
    if ('operationId' in value) follow(value, adding);
    else {
      await invalidate(value.manifest.id);
      if (adding) addSource(value.manifest.id);
      else message.success(t("已安装 {{name}}", { name: pluginName(value.manifest) }));
    }
    setIntent(null);
  }
  const bundle = useMutation({ mutationFn: (item: PluginInspection) => api.installBundledPlugin(item.revision),
    onSuccess: value => installed(value, true),
    onError: error => {
      void client.invalidateQueries({ queryKey: ['bundled-plugins'] });
      notification.error({ title: messageText(error) });
    }
  });
  const remove = useMutation({ mutationFn: (id: string) => api.removePlugin(id), onSuccess: async (value, id) => {
    if (value) follow(value);
    else { await invalidate(id); message.success(t("插件已移除")); }
  }, onError: error => notification.error({ title: messageText(error) }) });
  const busy = !!operationId || remove.isPending || bundle.isPending || !!intent;
  return <PluginContext.Provider value={{
    busy, installing: bundle.isPending ? bundle.variables.manifest.id : change.data?.pluginId,
    install: (options = {}) => setIntent(options),
    installBundle: item => bundle.mutate(item),
    remove: ({ manifest }) => modal.confirm({
      title: t('移除「{{name}}」？', { name: pluginName(manifest) }), content: t("相关来源将暂停读取，重新安装后可恢复。"),
      okText: t("移除"), okButtonProps: { danger: true }, cancelText: t("取消"), onOk: () => remove.mutateAsync(manifest.id)
    })
  }}>
    {children}
    {intent && <Suspense><PluginInstaller api={api} {...intent} close={() => setIntent(null)} installed={value => installed(value, !!intent.addSource)} /></Suspense>}
  </PluginContext.Provider>;
}
