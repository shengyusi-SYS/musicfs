import { t } from '../i18n';
import { useId, useState } from 'react';
import { App, Button, Form, Input, Modal, QRCode, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { CheckOutlined, CopyOutlined, DatabaseOutlined, EditOutlined, EyeInvisibleOutlined, EyeOutlined, MobileOutlined, QrcodeOutlined, SettingOutlined, WindowsOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorBoundary } from 'react-error-boundary';
import type { Api } from '../api';
import type { Connection } from '../../contracts/management';
import type { DavCredentials } from '../../contracts/dav-access';
import { davImportUrl } from './dav-link';
import { Failure } from '../components/feedback';
import DesktopNetwork from './desktop-network';
import DesktopHttps from './desktop-https';
import { SharedReadCacheDialog } from './cache-settings';

function CopyField({ label, value, options, onChange }: { label: string; value: string; options?: string[]; onChange?: (value: string) => void }) {
  const id = useId();
  return <div className="copy-field"><label htmlFor={id}>{label}</label><div className="copy-field-input">
    {options && options.length > 1 && onChange
      ? <Select id={id} className="copy-field-select" value={value} options={options.map(address => ({ value: address, label: address }))} onChange={onChange} />
      : <Input id={id} value={value} readOnly autoComplete="off" onFocus={event => event.target.select()} />}
    <Typography.Text className="dav-copy" copyable={{ text: value,
      tooltips: [t('复制{{label}}', { label }), t('已复制{{label}}', { label })],
      icon: [<><CopyOutlined />{t("复制")}</>, <><CheckOutlined />{t("已复制")}</>]
    }} />
  </div></div>;
}

function workerAddress(value: Connection) {
  return new URL(value.davPath.replace(/\/?$/, '/'), location.origin).href;
}

function isLanAddress(url: string) {
  return !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
}

type Dialog = 'access' | 'edit' | 'scan' | 'cache' | 'https';

export function DavConnection({ api, desktop }: { api: Api; desktop: boolean }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [showCredentials, setShowCredentials] = useState(false);
  const [selected, select] = useState('');
  const connection = useQuery({ queryKey: ['connection'], queryFn: ({ signal }) => api.connection(signal) });
  const network = useQuery({ queryKey: ['desktop-network'], queryFn: ({ signal }) => api.desktopNetwork(signal), enabled: desktop });
  const value = connection.data;
  const access = network.data?.active.davAccess;
  const addresses = desktop ? network.data?.davUrls ?? [] : value ? [workerAddress(value)] : [];
  const address = addresses.includes(selected) ? selected : addresses.find(isLanAddress) ?? addresses[0];
  const close = () => setDialog(current => current === dialog ? null : current);
  return <section className="surface device-panel" aria-labelledby="dav-heading">
    <header className="device-heading">
      <span className="device-symbol"><MobileOutlined /></span>
      <div className="device-title">
        <h2 id="dav-heading">{t("WebDAV 播放器")}</h2>
        <div className="device-description">{t("在手机或其他播放器中使用")}</div>
      </div>
      {desktop && <div className="device-access">
        {access && <Tag color={access === 'lan' ? 'success' : 'default'}>{access === 'lan' ? t("局域网设备") : t("仅本机")}</Tag>}
        <Button icon={<SettingOutlined />} onClick={() => setDialog('access')}>{t("访问设置")}</Button>
      </div>}
    </header>
    <Failure error={connection.error} retry={() => void connection.refetch()} />
    <Failure error={network.error} retry={() => void network.refetch()} />
    {connection.isPending || (desktop && network.isPending) ? <Skeleton active paragraph={{ rows: 1 }} /> :
      address && <CopyField label={access === 'local' ? t("本机 WebDAV 地址") : t("WebDAV 地址")} value={address} options={addresses} onChange={select} />}
    {value && <>
      <div className="device-buttons">
        <Button type="primary" icon={<QrcodeOutlined />} onClick={() => setDialog('scan')}>{t("扫码导入")}</Button>
        <Button icon={showCredentials ? <EyeInvisibleOutlined /> : <EyeOutlined />} aria-expanded={showCredentials} onClick={() => setShowCredentials(!showCredentials)}>
          {showCredentials ? t("收起账号密码") : t("查看账号密码")}
        </Button>
        {showCredentials && <Button type="text" icon={<EditOutlined />} onClick={() => setDialog('edit')}>{t("修改账号密码")}</Button>}
      </div>
      {showCredentials && <div className="credential-grid">
        <CopyField label={t("用户名")} value={value.username} /><CopyField label={t("密码")} value={value.password} />
      </div>}
      {dialog === 'edit' && <DavCredentialsDialog api={api} value={value} close={close} />}
      {dialog === 'scan' && <DavImportDialog api={api} value={value} desktop={desktop} preferredAddress={address ?? ''} selectAddress={select} close={close} />}
    </>}
    {desktop && <div className="device-options">
      <Button type="text" icon={<DatabaseOutlined />} onClick={() => setDialog('cache')}>{t("WebDAV 读取缓存")}</Button>
      {network.data?.machine?.platform === 'win32' &&
        <Button type="text" icon={<WindowsOutlined />} onClick={() => setDialog('https')}>{t("Windows 资源管理器原生映射")}</Button>}
    </div>}
    {dialog === 'access' && <Modal title={t("WebDAV 访问设置")} open onCancel={close} footer={null}>
      <DesktopNetwork api={api} scope="dav" onSaved={close} />
    </Modal>}
    {dialog === 'cache' && <SharedReadCacheDialog api={api} onClose={close} />}
    {dialog === 'https' && <Modal title={t("Windows 资源管理器原生映射")} open onCancel={close} footer={null}>
      <DesktopHttps api={api} />
    </Modal>}
  </section>;
}

function DavCredentialsDialog({ api, value, close }: { api: Api; value: Connection; close(): void }) {
  const client = useQueryClient(); const { message } = App.useApp();
  const save = useMutation({ mutationFn: (credentials: DavCredentials) => api.saveConnection(credentials),
    onSuccess: next => { client.setQueryData(['connection'], next); message.success(t("WebDAV 账号密码已保存")); close(); } });
  return <Modal title={t("WebDAV 账号密码")} open onCancel={close} footer={null} destroyOnHidden>
    <Typography.Paragraph type="secondary">{t("保存后，已有播放器需更新连接信息。")}</Typography.Paragraph>
    <Form<DavCredentials> layout="vertical" initialValues={{ username: value.username, password: value.password }} onFinish={credentials => save.mutate({ ...credentials, username: credentials.username.trim() })} disabled={save.isPending}>
      <Form.Item label={t("用户名")} name="username" rules={[{ required: true, whitespace: true, message: t("请输入用户名") }, { max: 128 }, { pattern: /^[^:\u0000-\u001f\u007f]+$/, message: t("用户名不能包含冒号或控制字符") }]}><Input autoComplete="off" autoFocus maxLength={128} /></Form.Item>
      <Form.Item label={t("密码")} name="password" rules={[{ required: true, message: t("请输入密码") }, { max: 256 }, { pattern: /^[^\u0000-\u001f\u007f]+$/, message: t("密码不能包含换行等控制字符") }]}><Input autoComplete="off" maxLength={256} /></Form.Item>
      <Failure error={save.error} /><Space><Button type="primary" htmlType="submit" loading={save.isPending}>{t("保存")}</Button><Button onClick={close}>{t("取消")}</Button></Space>
    </Form>
  </Modal>;
}

function DavImportDialog({ api, value, desktop, preferredAddress, selectAddress, close }: { api: Api; value: Connection; desktop: boolean; preferredAddress: string; selectAddress(value: string): void; close(): void }) {
  const network = useQuery({ queryKey: ['desktop-network'], queryFn: ({ signal }) => api.desktopNetwork(signal), enabled: desktop, refetchOnMount: 'always' });
  const addresses = desktop
    ? network.data?.active.davAccess === 'lan' ? network.data.davUrls.filter(isLanAddress) : []
    : [workerAddress(value)];
  const address = network.isError ? undefined : addresses.includes(preferredAddress) ? preferredAddress : addresses[0];
  const url = address ? davImportUrl(address, value) : '';
  return <Modal title={t("扫码导入 WebDAV")} open onCancel={close} footer={null} destroyOnHidden>
    <Failure error={network.error} retry={() => void network.refetch()} />
    {desktop && (network.isPending || network.isFetching) ? <Skeleton active /> : address ? <>
      {addresses.length > 1 && <Select className="dav-address-select" aria-label={t("WebDAV 扫码地址")} value={address} options={addresses.map(item => ({ value: item, label: item }))} onChange={selectAddress} />}
      <div className="dav-qr"><ErrorBoundary fallback={<Typography.Text>{t("连接信息较长，请手动填入播放器。")}</Typography.Text>}><QRCode value={url} size={240} marginSize={4} /></ErrorBoundary></div>
      <Typography.Paragraph type="secondary">{t("用支持连接地址导入的播放器扫码，二维码包含用户名和密码。")}</Typography.Paragraph>
      <CopyField label={t("含账号密码的连接地址")} value={url} />
    </> : !network.isError && (network.data?.active.davAccess === 'local' ? <>
      <Typography.Paragraph>{t("用手机扫码前，请先允许局域网设备访问 WebDAV。")}</Typography.Paragraph>
      <DesktopNetwork api={api} scope="dav" />
    </> : <>
      <Typography.Paragraph>{t("暂未找到局域网地址，请连接网络后重试。")}</Typography.Paragraph>
      <Button onClick={() => void network.refetch()}>{t("重新检测")}</Button>
    </>)}
  </Modal>;
}
