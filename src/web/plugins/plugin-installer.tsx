import { t, pluginName } from '../i18n';
import { useState } from 'react';
import { Alert, Button, Collapse, Descriptions, Input, Modal, Spin, Tabs, Typography, Upload } from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { PluginInstallation, Status } from '../../contracts/management';
import type { PluginChange } from '../../contracts/plugin-changes';
import type { Api } from '../api';
import { Failure } from '../components/feedback';
import './plugin-installer.css';

type PackageInput = { kind: 'file'; file: File } | { kind: 'url'; url: string };
type Props = {
  api: Api; close(): void; target?: PluginInstallation; addSource?: boolean;
  installed(value: PluginInstallation | PluginChange): Promise<void>;
};

export default function PluginInstaller({ api, close, installed, target, addSource }: Props) {
  const desktop = useQueryClient().getQueryData<Status>(['status'])?.host === 'desktop';
  const [mode, setMode] = useState('file');
  const [url, setUrl] = useState('');
  const inspect = useMutation({ mutationFn: (input: PackageInput) => input.kind === 'file' ? api.inspectPlugin(input.file) : api.inspectPluginUrl(input.url) });
  const install = useMutation({ mutationFn: (input: PackageInput) => input.kind === 'file' ? api.install(input.file) : api.installUrl(input.url), onSuccess: installed });
  const input = inspect.variables;
  const value = inspect.data;
  const updating = target?.status === 'active';
  const action = updating ? t("更新插件") : target ? t("重新安装") : t("安装插件");
  const busy = inspect.isPending || install.isPending;
  const problem = value && (target && target.manifest.id !== value.manifest.id
    ? t("请选择 {{name}} 的插件包", { name: pluginName(target.manifest) })
    : !value.compatibility.apiCompatible ? t("请先升级 MusicFS，再安装此插件")
    : !value.compatibility.hostCompatible ? t("此插件不支持当前运行环境") : null);
  function check(next: PackageInput) { install.reset(); inspect.mutate(next); }
  function reset() { inspect.reset(); install.reset(); }
  function checkUrl() { if (url.trim() && !busy && !value) check({ kind: 'url', url: url.trim() }); }
  return <Modal title={action} open onCancel={() => { if (!install.isPending) close(); }} closable={!install.isPending} footer={null} width={520} destroyOnHidden>
    {target && <div className="plugin-target">{pluginName(target.manifest)} <span>{target.manifest.version}</span></div>}
    <Tabs activeKey={mode} onChange={key => { setMode(key); reset(); }} items={[
      { key: 'file', label: t("本地文件"), disabled: busy, children:
        <Upload.Dragger className="plugin-upload" accept=".zip,application/zip" maxCount={1} disabled={busy} showUploadList={false}
          beforeUpload={(file, files) => { if (file === files[0]) check({ kind: 'file', file }); return Upload.LIST_IGNORE; }}>
          <InboxOutlined aria-hidden="true" />
          <strong>{input?.kind === 'file' ? input.file.name : t("点击选择或拖入插件 ZIP")}</strong>
          {desktop && !input && <span>{t("随包插件位于桌面包的 plugins 文件夹中。")}</span>}
        </Upload.Dragger> },
      { key: 'url', label: t("下载链接"), disabled: busy, children: <div className="field-block">
        <label htmlFor="plugin-url">{t("插件 ZIP 地址")}</label><Input id="plugin-url" type="url" value={url} disabled={busy} placeholder="https://example.com/plugin.zip"
          allowClear onChange={event => { setUrl(event.target.value); reset(); }} onPressEnter={checkUrl} /></div> }
    ]} />
    {inspect.isPending && <div className="inline-loading"><Spin size="small" />{t("正在读取插件信息")}</div>}
    <Failure error={inspect.error} retry={input?.kind === 'file' ? () => check(input) : undefined} />
    {value && input && <><div className="plugin-summary"><Typography.Text strong>{pluginName(value.manifest)}</Typography.Text><Typography.Text type="secondary">{value.manifest.version}</Typography.Text></div>
      {problem && <Alert type="error" showIcon title={problem} />}
      <Collapse ghost size="small" items={[{ key: 'details', label: t("技术信息"), children: <Descriptions column={1} size="small" items={[
        { key: 'id', label: 'ID', children: value.manifest.id }, { key: 'api', label: t("接口版本"), children: value.manifest.apiRange },
        { key: 'hosts', label: t("运行环境"), children: [value.manifest.hosts.desktop && t("桌面"), value.manifest.hosts.worker && 'Worker'].filter(Boolean).join(' / ') }
      ]} /> }]} />
      <Failure error={install.error} /><Button type="primary" block disabled={!!problem} loading={install.isPending} onClick={() => install.mutate(input)}>
        {addSource ? t("安装并添加来源") : updating ? t("更新插件") : t("安装")}
      </Button>
    </>}
    {!value && !inspect.isPending && mode === 'url' && <Button type="primary" block disabled={!url.trim()} onClick={checkUrl}>{t("继续")}</Button>}
  </Modal>;
}
