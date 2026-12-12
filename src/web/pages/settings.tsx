import './settings.css';
import { t } from '../i18n';
import { App, Button, Form, Input, Grid, Select, Skeleton, Tabs, Switch, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DesktopPreferences } from '../../contracts/desktop';
import type { Api } from '../api';
import DesktopNetwork from '../components/desktop-network';
import { Failure } from '../components/feedback';
import { UpdateRules } from '../components/update-rules';
import DesktopDiagnostics from '../components/desktop-diagnostics';

export default function Settings({ api, desktop, tab, setTab }: {
  api: Api; desktop: boolean; tab: string; setTab(value: string): void;
}) {
  const screens = Grid.useBreakpoint();
  const items = [
    { key: 'account', label: t("登录账号"), children: <AccountSettings api={api} /> },
    ...(desktop ? [
      { key: 'startup', label: t("启动与挂载"), children: <DesktopStartup api={api} /> },
      { key: 'network', label: t("管理页面访问"), children: <section className="surface"><DesktopNetwork api={api} scope="management" /></section> }
    ] : []),
    { key: 'updates', label: t("自动更新"), children: <UpdateRules api={api} /> },
    ...(desktop ? [{ key: 'logs', label: t("日志与诊断"), children: <DesktopDiagnostics api={api} /> }] : [])
  ];
  return <Tabs className="settings-tabs" activeKey={tab} onChange={setTab} items={items}
    renderTabBar={(props, TabBar) => screens.md ? <TabBar {...props} /> :
      <Select className="settings-picker" aria-label={t("设置")} size="large" value={tab} onChange={setTab}
        options={items.map(({ key, label }) => ({ value: key, label }))} />} />;
}

function AccountSettings({ api }: { api: Api }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const access = useQuery({ queryKey: ['access'], queryFn: () => api.access() });
  const [form] = Form.useForm<{ username: string; password: string }>();
  const account = useMutation({ mutationFn: (values: { username: string; password: string }) => api.saveAccount(values.username.trim(), values.password),
    onSuccess: (value, submitted) => { client.setQueryData(['access'], { ...access.data, ...value }); form.setFieldsValue({ username: value.username ?? submitted.username.trim(), password: '' }); message.success(t("登录账号已保存")); } });
  return <section className="surface"><div className="section-heading"><Typography.Title level={3}>{t("登录账号")}</Typography.Title></div>
    <Failure error={access.error} retry={() => void access.refetch()} />
    {access.isPending ? <Skeleton active /> : <Form form={form} className="account-form" layout="vertical" disabled={account.isPending} requiredMark={false} initialValues={{ username: access.data?.passwordConfigured ? access.data.username : 'admin' }} onFinish={values => account.mutate(values)}>
      <Form.Item label={t("用户名")} name="username" rules={[{ required: true, whitespace: true, message: t("请输入用户名") }, { max: 64 }]}><Input autoComplete="username" maxLength={64} /></Form.Item>
      <Form.Item label={access.data?.passwordConfigured ? t("新密码") : t("密码")} name="password" validateTrigger="onBlur" rules={[{ required: true, message: t("请输入密码") }, { min: 8, max: 128, message: t("密码须为 8—128 个字符") }]}><Input.Password autoComplete="new-password" placeholder={t("密码须为 8—128 个字符")} /></Form.Item>
      <Failure error={account.error} /><Button type="primary" htmlType="submit" loading={account.isPending}>{access.data?.passwordConfigured ? t("保存账号与密码") : t("设置登录账号")}</Button>
    </Form>}
  </section>;
}

function DesktopStartup({ api }: { api: Api }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const preferences = useQuery({ queryKey: ['desktop-preferences'], queryFn: ({ signal }) => api.desktopPreferences(signal) });
  const save = useMutation({ mutationFn: (settings: DesktopPreferences) => api.saveDesktopPreferences(settings), onSuccess: value => {
    client.setQueryData(['desktop-preferences'], value); message.success(t("设置已保存"));
  } });
  const desktopIntegration = preferences.data?.integration.enabled !== false;
  const rows: { key: keyof DesktopPreferences; label: string }[] = [
    ...(desktopIntegration ? [
      { key: 'launchAtLogin' as const, label: t("登录系统后启动 MusicFS") },
      { key: 'openOnLaunch' as const, label: t("手动启动时打开管理页面") },
      { key: 'openOnLogin' as const, label: t("登录系统自启时打开管理页面") }
    ] : []),
    { key: 'autoMount', label: t("启动时恢复自动挂载") },
    { key: 'retryAutoMount', label: t("挂载暂时失败后自动重试") }
  ];
  return <section className="surface"><div className="section-heading"><Typography.Title level={3}>{t("启动与挂载")}</Typography.Title></div>
    <Failure error={preferences.error} retry={() => void preferences.refetch()} /><Failure error={save.error} />
    {preferences.data?.integration.error && <Typography.Paragraph type="secondary">{preferences.data.integration.error}</Typography.Paragraph>}
    {preferences.isPending ? <Skeleton active /> : preferences.data && rows.map(row => <div className="setting-row" key={row.key}>
      <label htmlFor={'preference-' + row.key}>{row.label}</label><Switch id={'preference-' + row.key} checked={preferences.data.settings[row.key]} loading={save.isPending && save.variables?.[row.key] !== preferences.data.settings[row.key]}
        disabled={save.isPending || row.key === 'retryAutoMount' && !preferences.data.settings.autoMount}
        onChange={value => save.mutate({ ...preferences.data.settings, [row.key]: value })} />
    </div>)}
  </section>;
}
