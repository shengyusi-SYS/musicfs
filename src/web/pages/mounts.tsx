import { t, messageText } from '../i18n';
import { useState } from 'react';
import { Alert, App, Button, Collapse, Dropdown, Form, Input, Modal, Radio, Skeleton, Space, Switch, Tag, Typography } from 'antd';
import { DesktopOutlined, MoreOutlined, PlusOutlined, FolderOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type Api } from '../api';
import { CACHE_YEAR_HOURS, MOUNT_FILE_CACHE_MIB, directoryCacheDefault } from '../../contracts/cache-defaults';
import type { MountCacheSettings, MountInput, MountView } from '../../contracts/mounts';
import type { DisplayMessage } from '@musicfs/plugin-api';
import { Failure } from '../components/feedback';
import { CacheSummary, MountCacheFields } from '../components/cache-settings';

const labels: Record<MountView['state'], string> = { get starting() { return t("正在挂载"); }, get mounted() { return t("已挂载"); }, get unmounting() { return t("正在卸载"); }, get stopped() { return t("已卸载"); }, get error() { return t("挂载失败"); } };
type Fields = { name?: string; mountPoint?: string; autoMount: boolean; directoryCacheSeconds: number; fileCacheMaxMiB: number; fileCacheMaxAgeHours: number; url?: string; username?: string; password?: string };

type MountDialog = { kind: 'add' } | { kind: 'rename' | 'cache'; item: MountView };
type MountAction = { kind: 'mount' | 'unmount' | 'remove' | 'refresh'; id: string } | { kind: 'auto'; id: string; enabled: boolean };

export default function Mounts({ api }: { api: Api }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const [dialog, setDialog] = useState<MountDialog | null>(null);
  const close = () => setDialog(current => current === dialog ? null : current);
  const network = useQuery({ queryKey: ['desktop-network'], queryFn: ({ signal }) => api.desktopNetwork(signal) });
  const machine = network.data?.machine;
  const systemName = machine && ({ win32: 'Windows', linux: 'Linux', darwin: 'macOS' }[machine.platform] ?? machine.platform);
  const mountLocation = machine ? t("挂载位置：{{value0}} · {{value1}}", { value0: machine.name, value1: systemName }) : t("挂载到运行 MusicFS 的设备");
  const mounts = useQuery({ queryKey: ['mounts'], queryFn: ({ signal }) => api.mounts(signal),
    refetchInterval: query => {
      const items = query.state.data ?? [];
      if (items.some(item => ['starting', 'unmounting'].includes(item.state))) return 3000;
      return items.some(item => item.state === 'mounted') ? 15000 : false;
    } });
  const action = useMutation({
    mutationFn: (command: MountAction): Promise<void | MountView> => {
      switch (command.kind) {
        case 'mount': return api.remount(command.id);
        case 'unmount': return api.unmount(command.id);
        case 'remove': return api.removeMount(command.id);
        case 'auto': return api.configureMountAutoMount(command.id, command.enabled);
        case 'refresh': return api.refreshMount(command.id);
      }
    },
    onSuccess: (result, command) => {
      if (command.kind === 'mount' && result?.state === 'mounted') message.success(t("已重新挂载"));
      if (command.kind === 'unmount') message.success(t("已正常卸载"));
      if (command.kind === 'remove') message.success(t("挂载项已移除"));
      if (command.kind === 'refresh') message.success(t("已清除挂载目录缓存，下次打开目录时重新读取"));
    },
    onSettled: (_result, _error, command) => command.kind === 'refresh' ? undefined : client.invalidateQueries({ queryKey: ['mounts'] })
  });
  const missingDependency = machine?.platform === 'win32' && mounts.data?.some(item => item.error?.code === 'dependency_missing');
  if (mounts.error instanceof ApiError && mounts.error.status === 404) return null;
  return <section className="surface device-panel" aria-labelledby="mount-heading">
    <header className="device-heading">
      <span className="device-symbol"><DesktopOutlined /></span>
      <div className="device-title">
        <h2 id="mount-heading">{t("磁盘挂载")}</h2>
        <div className="device-description">{mountLocation}</div>
      </div>
      <Button type="primary" icon={<PlusOutlined />} disabled={!mounts.isSuccess || action.isPending} onClick={() => setDialog({ kind: 'add' })}>{t("添加挂载")}</Button>
    </header>
    {missingDependency && dialog?.kind !== 'add' && <MountPrerequisites api={api} />}
    <Failure error={mounts.error} retry={() => void mounts.refetch()} />
    <Failure error={action.error} />
    {mounts.isPending ? <Skeleton active paragraph={{ rows: 1 }} /> : mounts.isSuccess && !mounts.data.length
      ? <div className="mount-empty">{t("给音乐一个盘符，或挂载到文件夹")}</div>
      : mounts.data?.map(item => {
        const pending = action.isPending && action.variables.id === item.id ? action.variables.kind : null;
        const busy = action.isPending || item.state === 'starting' || item.state === 'unmounting';
        return <article className="device-mount" key={item.id}>
          <FolderOutlined className="mount-icon" />
          <div className="mount-identity">
            <div className="mount-name">
              <Typography.Text strong>{item.name}</Typography.Text>
              <Tag color={item.state === 'mounted' ? 'success' : item.state === 'error' ? 'error' : 'default'}>{labels[item.state]}</Tag>
            </div>
            {item.mountPoint !== '*' && <Typography.Text className="mount-location" copyable={{ text: item.mountPoint }}>{item.mountPoint}</Typography.Text>}
            {item.source.kind === 'remote' && <div className="secondary-id">{item.source.url}</div>}
            {item.error && <div role="alert" className="inline-error">{messageText(item.error)}</div>}
          </div>
          <div className="mount-actions">
            <label className="mount-auto"><Switch size="small" checked={item.autoMount} disabled={busy}
              loading={pending === 'auto'}
              onChange={enabled => action.mutate({ kind: 'auto', id: item.id, enabled })} />{t("自动挂载")}</label>
            {item.state === 'mounted'
              ? <Button loading={pending === 'unmount'} disabled={busy} onClick={() => action.mutate({ kind: 'unmount', id: item.id })}>{t("卸载")}</Button>
              : <Button loading={pending === 'mount'} disabled={busy} onClick={() => action.mutate({ kind: 'mount', id: item.id })}>{item.state === 'error' ? t("重新挂载") : t("挂载")}</Button>}
            <Dropdown trigger={['click']} disabled={busy} menu={{ items: [
              { key: 'rename', label: t("重命名"), onClick: () => setDialog({ kind: 'rename', item }) },
              ...(item.state === 'mounted' ? [
                { key: 'remount', label: t("重新挂载"), onClick: () => action.mutate({ kind: 'mount', id: item.id }) },
                { key: 'refresh', label: t("刷新目录缓存"), onClick: () => action.mutate({ kind: 'refresh', id: item.id }) }
              ] : []),
              { key: 'cache', label: t("缓存设置"), onClick: () => setDialog({ kind: 'cache', item }) },
              { type: 'divider' }, { key: 'remove', label: t("移除挂载和缓存"), danger: true, onClick: () => action.mutate({ kind: 'remove', id: item.id }) }
            ] }}><Button type="text" icon={<MoreOutlined />} aria-label={item.name + t("的更多操作")} /></Dropdown>
          </div>
        </article>;
      })}
    {dialog?.kind === 'add' && <AddMountDialog api={api} mountLocation={mountLocation} close={close} />}
    {dialog?.kind === 'rename' && <RenameMountDialog api={api} item={dialog.item} close={close} />}
    {dialog?.kind === 'cache' && <MountCacheDialog api={api} item={dialog.item} close={close} />}
  </section>;
}

// Inspect WinFsp only when setting up a mount or resolving a missing dependency.
function MountPrerequisites({ api, children }: { api: Api; children?(windows: boolean): React.ReactNode }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const prerequisites = useQuery({ queryKey: ['mount-prerequisites'], queryFn: ({ signal }) => api.mountPrerequisites(signal),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2 });
  const install = useMutation({ mutationFn: () => api.installWinFsp(), onSuccess: value => {
    client.setQueryData(['mount-prerequisites'], value);
    if (value.state === 'ready') message.success(t("挂载组件已就绪，可继续挂载"));
  }, onError: () => { void prerequisites.refetch(); } });
  const info = prerequisites.data;
  return <>
    {prerequisites.isPending && <Skeleton active paragraph={{ rows: 1 }} />}
    <Failure error={prerequisites.error} retry={() => void prerequisites.refetch()} />
    <Failure error={install.error} />
    {info && (info.kind === 'winfsp' && info.state !== 'ready' ?
      <Alert showIcon type={info.state === 'error' ? 'warning' : 'info'} title={t(info.message)} className="mount-prerequisites"
        action={info.state === 'missing' && info.canInstall
          ? <Button loading={install.isPending} onClick={() => install.mutate()}>{t("安装挂载组件")}</Button>
          : info.state !== 'restart_required' && <Button loading={prerequisites.isFetching} onClick={() => void prerequisites.refetch()}>{t("重新检测")}</Button>} />
      : children?.(info.kind === 'winfsp'))}
  </>;
}

function AddMountDialog({ api, mountLocation, close }: { api: Api; mountLocation: string; close(): void }) {
  return <Modal title={t("添加挂载")} open onCancel={close} footer={null}>
    <Typography.Paragraph type="secondary">{mountLocation}</Typography.Paragraph>
    <MountPrerequisites api={api}>{windows => <MountForm api={api} windows={windows} close={close} />}</MountPrerequisites>
  </Modal>;
}

function MountForm({ api, windows, close }: { api: Api; windows: boolean; close(): void }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const [kind, setKind] = useState<'local' | 'remote'>('local'); const [form] = Form.useForm<Fields>();
  const [mountError, setMountError] = useState<string | DisplayMessage>('');
  const mount = useMutation({ mutationFn: (input: MountInput) => api.mount(input), onSuccess: async result => {
    await client.invalidateQueries({ queryKey: ['mounts'] });
    if (result.state !== 'mounted') { setMountError(result.error ?? t("挂载尚未就绪，请检查状态后重试。")); return; }
    close(); message.success(t("挂载已就绪"));
  }, onError: () => { void client.invalidateQueries({ queryKey: ['mounts'] }); } });
  function submit(values: Fields) {
    setMountError('');
    const source: MountInput['source'] = kind === 'local' ? { kind: 'local' } : { kind: 'remote', url: values.url!, username: values.username!, password: values.password! };
    mount.mutate({ mountPoint: values.mountPoint?.trim() || (windows ? '*' : ''), source, directoryCacheSeconds: values.directoryCacheSeconds,
      fileCacheMaxMiB: values.fileCacheMaxMiB, fileCacheMaxAgeHours: values.fileCacheMaxAgeHours, autoMount: values.autoMount,
      ...(values.name?.trim() ? { name: values.name.trim() } : {}) });
  }
  return <Form form={form} disabled={mount.isPending} layout="vertical" onFinish={submit} preserve={false}
    initialValues={{ directoryCacheSeconds: directoryCacheDefault(kind), fileCacheMaxMiB: MOUNT_FILE_CACHE_MIB, fileCacheMaxAgeHours: CACHE_YEAR_HOURS, autoMount: true }}>
    <Form.Item label={t("音乐目录")}><Radio.Group value={kind} onChange={event => {
      const next = event.target.value as 'local' | 'remote';
      if (form.getFieldValue('directoryCacheSeconds') === directoryCacheDefault(kind)) form.setFieldValue('directoryCacheSeconds', directoryCacheDefault(next));
      setKind(next);
    }} options={[{ label: t("当前 MusicFS"), value: 'local' }, { label: t("其他 WebDAV"), value: 'remote' }]} /></Form.Item>
    {kind === 'remote' && <><Form.Item label={t("WebDAV 地址")} name="url" rules={[{ required: true, type: 'url', message: t("请输入完整 WebDAV 地址") }]}><Input placeholder="https://music.example.com/dav" /></Form.Item>
      <Form.Item label={t("用户名")} name="username" rules={[{ required: true, message: t("请输入用户名") }]}><Input autoComplete="off" /></Form.Item>
      <Form.Item label={t("密码")} name="password" rules={[{ required: true, message: t("请输入密码") }]}><Input.Password autoComplete="off" /></Form.Item></>}
    <Form.Item label={t("名称（可选）")} name="name"><Input maxLength={120} placeholder="MusicFS" /></Form.Item>
    <Form.Item label={windows ? t("盘符或挂载目录（可选）") : t("挂载目录")} name="mountPoint"
      extra={windows ? t("留空时自动分配盘符。") : undefined}
      rules={windows ? [] : [{ required: true, whitespace: true, message: t("请输入挂载目录") }]}>
      <Input placeholder={windows ? 'M:' : '/home/me/MusicFS'} />
    </Form.Item>
    <Collapse ghost items={[{ key: 'options', label: t("更多设置"), forceRender: true, children: <><Form.Item label={t("启动时自动挂载")} name="autoMount" valuePropName="checked"><Switch /></Form.Item><MountCacheFields /></> }]} />
    <Failure error={mount.error} />{mountError && <Alert className="feedback" type="error" showIcon title={messageText(mountError)} />}
    <Button type="primary" htmlType="submit" block loading={mount.isPending}>{t("挂载")}</Button>
  </Form>;
}

type MountDialogProps = { api: Api; item: MountView; close(): void };

function RenameMountDialog({ api, item, close }: MountDialogProps) {
  const client = useQueryClient(); const { message } = App.useApp();
  const rename = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => api.renameMount(id, name), onSuccess: async result => {
    await client.invalidateQueries({ queryKey: ['mounts'] });
    if (result.state === 'error') { message.error(t("名称已保存，重新挂载未完成，请查看挂载状态")); return; }
    close(); message.success(t("名称已更新"));
  }, onError: () => { void client.invalidateQueries({ queryKey: ['mounts'] }); } });
  return <Modal title={t("重命名挂载")} open onCancel={close} footer={null}>
    <Form<{ name: string }> initialValues={{ name: item.name }} layout="vertical" preserve={false} onFinish={({ name }) => rename.mutate({ id: item.id, name })}>
      <Form.Item label={t("名称")} name="name" rules={[{ required: true, whitespace: true, message: t("请输入名称") }, { max: 120 }]}><Input maxLength={120} autoFocus /></Form.Item>
      <Failure error={rename.error} /><Button type="primary" htmlType="submit" loading={rename.isPending} block>{item.state === 'mounted' ? t("保存并重新挂载") : t("保存")}</Button>
    </Form>
  </Modal>;
}

function MountCacheDialog({ api, item, close }: MountDialogProps) {
  const client = useQueryClient(); const { message } = App.useApp();
  const [cacheError, setCacheError] = useState<string | DisplayMessage>('');
  const [cacheTarget, setCacheTarget] = useState(item);
  const cacheStatus = useQuery({ queryKey: ['mount-cache', item.id],
    queryFn: ({ signal }) => api.mountCacheStatus(item.id, signal), staleTime: 0,
    refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false });
  const configureCache = useMutation({ mutationFn: ({ id, settings }: { id: string; settings: MountCacheSettings }) => api.configureMountCache(id, settings), onSuccess: async result => {
    await client.invalidateQueries({ queryKey: ['mounts'] });
    if (result.state === 'error') { setCacheError(result.error ?? t("设置已保存，重新挂载未完成，请检查后重试。")); return; }
    close(); message.success(result.state === 'mounted' ? t("挂载缓存设置已保存并重新挂载") : t("挂载缓存设置已保存"));
  }, onError: () => { void client.invalidateQueries({ queryKey: ['mounts'] }); } });
  const clearCache = useMutation({ mutationFn: (id: string) => api.clearMountCache(id), onSuccess: async result => {
    setCacheTarget(result);
    await Promise.all([client.invalidateQueries({ queryKey: ['mounts'] }), client.invalidateQueries({ queryKey: ['mount-cache', result.id] })]);
    if (result.state === 'error') { setCacheError(result.error ?? t("缓存已清理，重新挂载未完成，请检查后重试。")); return; }
    setCacheError(''); message.success(result.state === 'mounted' ? t("读取缓存已清理并重新挂载") : t("读取缓存已清理"));
  }, onError: () => { void client.invalidateQueries({ queryKey: ['mounts'] }); } });
  const changing = configureCache.isPending || clearCache.isPending;
  const { directoryCacheSeconds, fileCacheMaxMiB, fileCacheMaxAgeHours } = item;
  return <Modal title={item.name + t(" · 缓存设置")} open onCancel={close} footer={null}>
    <Failure error={cacheStatus.error} retry={() => void cacheStatus.refetch()} />
    {cacheStatus.data && <CacheSummary value={cacheStatus.data} />}
    {cacheStatus.data?.actualMode && cacheStatus.data.actualMode !== cacheStatus.data.configuredMode && <Alert className="feedback" type="warning" showIcon title={t("重新挂载后，缓存设置才会生效")} />}
    <Form<MountCacheSettings> initialValues={{ directoryCacheSeconds, fileCacheMaxMiB, fileCacheMaxAgeHours }} layout="vertical" preserve={false} onFinish={settings => { setCacheError(''); configureCache.mutate({ id: item.id, settings }); }}>
      <MountCacheFields />
      {cacheTarget.state === 'mounted' && <p className="muted-note">{t("保存或清理缓存时会重新挂载。")}</p>}
      <Failure error={configureCache.error} /><Failure error={clearCache.error} />{cacheError && <Alert className="feedback" type="error" showIcon title={messageText(cacheError)} />}
      <div className="dialog-actions"><Space wrap><Button danger loading={clearCache.isPending} disabled={!cacheStatus.data || changing} onClick={() => clearCache.mutate(item.id)}>{t("清理缓存")}</Button>
        <Button loading={cacheStatus.isFetching} onClick={() => void cacheStatus.refetch()}>{t("刷新统计")}</Button></Space><Button type="primary" htmlType="submit" loading={configureCache.isPending} disabled={changing}>{t("保存")}</Button></div>
    </Form>
  </Modal>;
}
