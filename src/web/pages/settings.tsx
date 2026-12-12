import './settings.css';
import { useState } from 'react';
import { Alert, App, Button, Form, Input, Skeleton, Switch, Tabs } from 'antd';
import { CalendarOutlined, FileTextOutlined, GlobalOutlined, PoweroffOutlined, QrcodeOutlined, UserOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DesktopPreferences } from '../../contracts/desktop';
import type { ManagementAccount } from '../../contracts/management-auth';
import type { Api } from '../api';
import { t, messageText } from '../i18n';
import DesktopNetwork from '../components/desktop-network';
import { Failure } from '../components/feedback';
import { PhoneAccess } from '../components/phone-access';
import { UpdateRules } from '../components/update-rules';
import DesktopDiagnostics from '../components/desktop-diagnostics';

export default function Settings({ api, desktop, tab, setTab }: {
  api: Api; desktop: boolean; tab: string; setTab(value: string): void;
}) {
  const groups = [
    { key: 'account', label: t("登录账号"), icon: UserOutlined, content: <AccountSettings api={api} /> },
    ...(desktop ? [
      { key: 'network', label: t("管理页面访问"), icon: GlobalOutlined, content: <ManagementNetwork api={api} /> },
      { key: 'startup', label: t("启动与挂载"), icon: PoweroffOutlined, content: <DesktopStartup api={api} /> }
    ] : []),
    { key: 'updates', label: t("自动更新"), icon: CalendarOutlined, content: <UpdateRules api={api} /> },
    ...(desktop ? [{ key: 'logs', label: t("日志与诊断"), icon: FileTextOutlined, content: <DesktopDiagnostics api={api} /> }] : [])
  ];
  // Tabs mount groups on first visit and keep drafts and active refreshes alive.
  return <div className="settings-workspace">
    <Tabs className="settings-layout" activeKey={tab} onChange={setTab}
      items={groups.map(({ key, label, content }) => ({ key, label, children: <div className="settings-group">{content}</div> }))}
      renderTabBar={({ id, activeKey, onTabClick }) => <nav className="settings-nav" aria-label={t("设置")}>
        {groups.map(({ key, label, icon: Icon }) => <button type="button" key={key} id={id + '-tab-' + key}
          aria-current={key === activeKey ? 'page' : undefined} onClick={event => onTabClick(key, event)}>
          <Icon aria-hidden="true" />{label}
        </button>)}
      </nav>} />
  </div>;
}

function AccountSettings({ api }: { api: Api }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const access = useQuery({ queryKey: ['access'], queryFn: () => api.access() });
  const [form] = Form.useForm<ManagementAccount>();
  const account = useMutation({ mutationFn: ({ username, password }: ManagementAccount) => api.saveAccount(username.trim(), password),
    onSuccess: (value, submitted) => {
      client.setQueryData(['access'], { ...access.data, ...value });
      form.setFieldsValue({ username: value.username ?? submitted.username.trim(), password: '' });
      message.success(t("登录账号已保存"));
    } });
  const configured = access.data?.passwordConfigured;
  return <section className="surface">
    <h2>{t("管理页面登录")}</h2>
    <Failure error={access.error} retry={() => void access.refetch()} />
    {access.isPending ? <Skeleton active /> : access.data &&
      <Form<ManagementAccount> form={form} className="account-form" layout="vertical" disabled={account.isPending} requiredMark={false}
        initialValues={{ username: configured ? access.data.username : 'admin' }} onFinish={values => account.mutate(values)}>
        <Form.Item label={t("用户名")} name="username" rules={[{ required: true, whitespace: true, message: t("请输入用户名") }, { max: 64 }]}>
          <Input autoComplete="username" maxLength={64} />
        </Form.Item>
        <Form.Item label={configured ? t("新密码") : t("密码")} name="password" validateTrigger="onBlur"
          extra={configured ? t("保存后，其他浏览器需重新登录。") : undefined}
          rules={[{ required: true, message: t("请输入密码") }, { min: 8, max: 128, message: t("密码须为 8—128 个字符") }]}>
          <Input.Password autoComplete="new-password" placeholder={t("密码须为 8—128 个字符")} />
        </Form.Item>
        <Failure error={account.error} />
        <Button type="primary" htmlType="submit" loading={account.isPending}>{configured ? t("保存账号与密码") : t("设置登录账号")}</Button>
      </Form>}
  </section>;
}

function ManagementNetwork({ api }: { api: Api }) {
  const [phoneOpen, setPhoneOpen] = useState(false);
  const network = useQuery({ queryKey: ['desktop-network'], queryFn: ({ signal }) => api.desktopNetwork(signal),
    select: value => value.active.managementAccess });
  const close = () => setPhoneOpen(false);
  return <section className="surface">
    <div className="section-heading">
      <h2>{t("管理页面访问")}</h2>
      {network.data === 'lan' && <Button icon={<QrcodeOutlined aria-hidden="true" />} onClick={() => setPhoneOpen(true)}>{t("手机访问")}</Button>}
    </div>
    <DesktopNetwork api={api} scope="management" />
    {phoneOpen && <PhoneAccess api={api} onClose={close} openSettings={close} />}
  </section>;
}

function DesktopStartup({ api }: { api: Api }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const preferences = useQuery({ queryKey: ['desktop-preferences'], queryFn: ({ signal }) => api.desktopPreferences(signal) });
  const save = useMutation({ mutationFn: (settings: DesktopPreferences) => api.saveDesktopPreferences(settings), onSuccess: value => {
    client.setQueryData(['desktop-preferences'], value); message.success(t("设置已保存"));
  } });
  const settings = preferences.data?.settings;
  const integration = preferences.data?.integration;
  function option(key: keyof DesktopPreferences, label: string, parent?: keyof DesktopPreferences) {
    if (!settings) return null;
    const inactive = !!parent && !settings[parent];
    return <div className={'setting-row' + (parent ? ' dependent' : '')}>
      <label htmlFor={'preference-' + key} aria-disabled={inactive}>{label}</label>
      <Switch id={'preference-' + key} checked={settings[key]} loading={save.isPending && save.variables[key] !== settings[key]}
        disabled={save.isPending || inactive} onChange={value => save.mutate({ ...settings, [key]: value })} />
    </div>;
  }
  return <>
    <Failure error={preferences.error} retry={() => void preferences.refetch()} /><Failure error={save.error} />
    {integration?.error && <Alert type="warning" showIcon title={messageText(integration.error)} />}
    {preferences.isPending ? <Skeleton active /> : settings && <>
      {integration?.enabled !== false && <section className="surface preference-group">
        <h2>{t("桌面启动")}</h2>
        {option('openOnLaunch', t("手动启动时打开管理页面"))}
        {option('launchAtLogin', t("登录系统后启动 MusicFS"))}
        {option('openOnLogin', t("登录系统自启时打开管理页面"), 'launchAtLogin')}
      </section>}
      <section className="surface preference-group">
        <h2>{t("自动挂载")}</h2>
        {option('autoMount', t("启动时恢复自动挂载"))}
        {option('retryAutoMount', t("挂载暂时失败后自动重试"), 'autoMount')}
      </section>
    </>}
  </>;
}
