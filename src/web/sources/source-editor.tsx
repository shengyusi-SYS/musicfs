import { t, pluginName } from '../i18n';
import { lazy, Suspense, useState } from 'react';
import { App, Button, Drawer, Empty, Input, Skeleton, Typography } from 'antd';
import { ArrowLeftOutlined, ArrowRightOutlined, ImportOutlined, LoadingOutlined, PlusOutlined } from '@ant-design/icons';
import { ErrorBoundary } from 'react-error-boundary';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Json } from '@musicfs/plugin-api';
import type { PluginInspection, SourceInstance, Status } from '../../contracts/management';
import { ApiError, type Api } from '../api';
import { Failure } from '../components/feedback';
import { usePluginActions } from '../plugins/plugin-actions';
import './source-editor.css';

const SchemaForm = lazy(() => import('./schema-form'));

type ChoiceProps = { api: Api; select(pluginId: string): void };
type EditorProps = {
  api: Api; initialPluginId?: string | null; close(): void;
  saved(instance: SourceInstance, authenticate: boolean): void;
};

function usePlugins(api: Api) {
  return useQuery({ queryKey: ['plugins'], queryFn: ({ signal }) => api.plugins(signal) });
}

function SourceChoices({ api, select }: ChoiceProps) {
  const desktop = useQueryClient().getQueryData<Status>(['status'])?.host === 'desktop';
  const plugins = usePlugins(api);
  const bundled = useQuery({ queryKey: ['bundled-plugins'], queryFn: ({ signal }) => api.bundledPlugins(signal),
    enabled: desktop, staleTime: Infinity });
  const actions = usePluginActions();
  const choices = new Map<string, { name: string; bundle?: PluginInspection }>();
  for (const { manifest, status } of plugins.data ?? []) {
    if (status === 'active') choices.set(manifest.id, { name: pluginName(manifest) });
  }
  const hasInstalled = choices.size > 0;
  for (const bundle of bundled.data ?? []) {
    if (plugins.isSuccess && bundle.compatibility.apiCompatible && bundle.compatibility.hostCompatible && !choices.has(bundle.manifest.id)) {
      choices.set(bundle.manifest.id, { name: pluginName(bundle.manifest), bundle });
    }
  }
  if (plugins.isPending || bundled.isLoading && !choices.size) return <Skeleton active paragraph={{ rows: 3 }} />;
  const install = <button type="button" className="source-choice source-import" disabled={actions.busy} onClick={() => actions.install({ addSource: true })}>
    <span className="source-initial"><PlusOutlined /></span><span>{t("安装插件")}<small>{t("本地 ZIP 或下载链接")}</small></span>
  </button>;
  return <>
    <Failure error={plugins.error} retry={() => void plugins.refetch()} />
    <div className="source-choices" role="group" aria-label={t("选择音乐来源")}>
      {!hasInstalled && install}
      {Array.from(choices, ([id, { name, bundle }]) => <button type="button" className="source-choice" key={id} disabled={actions.busy}
        onClick={() => bundle ? actions.installBundle(bundle) : select(id)}>
        <span className="source-initial" aria-hidden="true">{[...name][0]}</span>
        <span>{name}{bundle && <small>{t("安装并添加")} · v{bundle.manifest.version}</small>}</span>
        {actions.installing === id ? <LoadingOutlined /> : bundle ? <ImportOutlined /> : <ArrowRightOutlined />}
      </button>)}
      {hasInstalled && install}
    </div>
  </>;
}

export function SourceWelcome(props: ChoiceProps) {
  return <section className="source-welcome">
    <div className="source-record" aria-hidden="true"><i /><b /></div>
    <Typography.Title level={1}>{t("选择音乐来源")}</Typography.Title>
    <Typography.Paragraph type="secondary">{t("安装来源插件，或从已有插件添加音乐。")}</Typography.Paragraph>
    <SourceChoices {...props} />
  </section>;
}

export function SourceEditor({ api, initialPluginId, close, saved }: EditorProps) {
  const [choice, setChoice] = useState(initialPluginId);
  return <Drawer title={choice ? t("添加音乐来源") : t("选择音乐来源")} open onClose={close} size={516} destroyOnHidden>
    {choice ? <SourceSettings key={choice} api={api} initialPluginId={choice} close={close} saved={saved} change={() => setChoice(null)} />
      : <SourceChoices api={api} select={setChoice} />}
  </Drawer>;
}

function suggestName(name: string, instances: SourceInstance[] = []) {
  const used = new Set(instances.map(item => item.name));
  let candidate = name;
  for (let i = 2; used.has(candidate); i++) {
    const suffix = ' ' + i;
    candidate = name.slice(0, 120 - suffix.length) + suffix;
  }
  return candidate;
}

type SettingsProps = EditorProps & { instance?: SourceInstance; showPlugins?(): void; change?(): void };
export function SourceSettings({ api, instance, initialPluginId, close, saved, showPlugins, change }: SettingsProps) {
  const client = useQueryClient();
  const { message } = App.useApp();
  const [name, setName] = useState<string>();
  const plugins = usePlugins(api);
  const pluginId = instance?.pluginId ?? initialPluginId ?? '';
  const plugin = plugins.data?.find(value => value.status === 'active' && value.manifest.id === pluginId);
  const displayName = name ?? (plugin ? suggestName(pluginName(plugin.manifest), client.getQueryData<SourceInstance[]>(['instances'])) : '');
  const configuration = useQuery({ queryKey: ['configuration', pluginId], queryFn: ({ signal }) => api.configuration(pluginId, signal), enabled: !!plugin });
  const save = useMutation({ mutationFn: async (config: Json) => {
    if (!instance && !displayName.trim()) throw new Error(t("请为这个来源起个名字"));
    if (instance) {
      const result = await api.configure(instance.id, config);
      if (!result.ok) throw new ApiError(422, { error: result.error });
      return instance;
    }
    const result = await api.createInstance(pluginId, displayName.trim(), config);
    if (!result.ok) throw new ApiError(422, { error: result.error });
    return result.value;
  }, onSuccess: async value => {
    // Don't publish a new, unauthenticated account to automatic layout queries.
    // Finishing or closing Authentication refreshes the instance list.
    if (!instance && configuration.data?.authentication) { saved(value, true); return; }
    await client.invalidateQueries({ queryKey: ['instances'] });
    if (instance) {
      void client.invalidateQueries({ queryKey: ['library', 'directory'] });
      void client.invalidateQueries({ queryKey: ['directory-status', instance.id] });
      message.success(t("设置已保存")); close();
    } else saved(value, false);
  } });
  if (plugins.isPending) return <Skeleton active />;
  if (plugins.error) return <Failure error={plugins.error} retry={() => void plugins.refetch()} />;
  if (!plugin) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("此来源需要安装插件")}>
    <Button type="primary" onClick={showPlugins ?? change}>{showPlugins ? t("安装插件") : t("选择音乐来源")}</Button>
  </Empty>;
  return <div className="source-configuration">
    {!instance && <>
      <div className="selected-source"><strong>{pluginName(plugin.manifest)}</strong>
        <Button type="text" disabled={save.isPending} onClick={change} icon={<ArrowLeftOutlined />}>{t("更换来源")}</Button>
      </div>
      <div className="field-block"><label htmlFor="instance-name">{t("显示名称")}</label>
        <Input id="instance-name" value={displayName} maxLength={120} disabled={save.isPending} onChange={event => setName(event.target.value)} />
      </div>
    </>}
    <Failure error={configuration.error} retry={() => void configuration.refetch()} /><Failure error={save.error} />
    {configuration.isPending && <Skeleton active />}
    {configuration.data && <ErrorBoundary key={pluginId} fallbackRender={() => <Failure error={new Error(t("配置表单未能加载，请检查插件版本。"))} />}><Suspense fallback={<Skeleton active />}>
      <SchemaForm compact={!instance} configuration={configuration.data.configuration} value={instance?.config ?? {}} pending={save.isPending} error={save.error}
        submitLabel={instance ? t("保存") : configuration.data.authentication ? t("添加并登录") : t("添加来源")} onSubmit={config => save.mutate(config)} />
    </Suspense></ErrorBoundary>}
  </div>;
}
