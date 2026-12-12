import { t, currentLanguage, messageText } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Progress, Space, Typography } from 'antd';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RefreshScope, RefreshView } from '../../contracts/refreshes';
import type { Api } from '../api';
import { Failure } from '../components/feedback';
import { invalidateListings } from './music-listing';

export { pendingRefreshId } from './music-listing';
const active = (value: RefreshView | null | undefined) => value?.status === 'queued' || value?.status === 'running';

function newer(previous: RefreshView | null | undefined, next: RefreshView): RefreshView {
  if (!previous) return next;
  if (previous.operationId !== next.operationId) return Date.parse(previous.createdAt) > Date.parse(next.createdAt) ? previous : next;
  if (!active(previous) && active(next)) return previous;
  return Date.parse(previous.updatedAt) > Date.parse(next.updatedAt) ? previous : next;
}

/** Pure GETs restore persistent state; a separate serial mutation advances one page. */
export function usePersistentRefresh(api: Api, input: {
  instanceId?: string | undefined;
  operationId?: string | undefined;
  onCompleted?: ((view: RefreshView) => void) | undefined;
}) {
  const client = useQueryClient();
  const owner = input.instanceId ?? input.operationId ?? '';
  const [selected, setSelected] = useState<{ owner: string; id: string; pendingId: string | undefined } | null>(null);
  const callback = useRef(input.onCompleted); callback.current = input.onCompleted;
  const watched = useRef(new Set<string>());
  const pendingNotice = useRef<{ owner: string; id: string } | null>(null);
  const pacing = useRef({ operationId: '', delay: 150 });
  const current = useQuery({ queryKey: ['refresh-current', input.instanceId], enabled: !!input.instanceId,
    queryFn: ({ signal }) => api.currentRefresh(input.instanceId!, signal), retry: false });
  const selectedId = selected?.owner === owner ? selected.id : undefined;
  const operationId = selectedId ?? input.operationId ?? current.data?.operationId;
  useEffect(() => {
    const id = input.operationId;
    if (!id || pendingNotice.current?.owner === owner && pendingNotice.current.id === id) return;
    pendingNotice.current = { owner, id };
    // The first GET may already be terminal when the host finished a cold read.
    watched.current.add(id);
    setSelected(previous => previous?.owner === owner && previous.pendingId === id ? previous : { owner, id, pendingId: id });
  }, [owner, input.operationId]);
  const operation = useQuery({ queryKey: ['refresh', operationId], enabled: !!operationId,
    queryFn: async ({ signal }) => {
      const next = await api.refreshOperation(operationId!, signal);
      return newer(client.getQueryData<RefreshView>(['refresh', operationId]), next);
    }, retry: false,
    initialData: () => current.data?.operationId === operationId ? current.data ?? undefined : undefined,
    refetchInterval: query => active(query.state.data) ? 2_000 : false });
  const view = operation.data ?? (current.data?.operationId === operationId ? current.data : undefined);
  const accept = (next: RefreshView) => {
    client.setQueryData<RefreshView>(['refresh', next.operationId], previous => newer(previous, next));
    client.setQueryData<RefreshView | null>(['refresh-current', next.instanceId], previous => newer(previous, next));
  };
  const start = useMutation({ mutationFn: (request: { instanceId: string; scope: RefreshScope }) => api.startRefresh(request.instanceId, request.scope),
    onSuccess: value => {
      pacing.current = { operationId: value.operationId, delay: 150 }; accept(value); watched.current.add(value.operationId);
      setSelected({ owner: value.instanceId, id: value.operationId, pendingId: input.operationId });
    } });
  const step = useMutation({ mutationKey: ['refresh-step', operationId], scope: { id: `refresh:${operationId ?? 'none'}` },
    mutationFn: (id: string) => api.stepRefresh(id), onSuccess: next => {
      const previous = client.getQueryData<RefreshView>(['refresh', next.operationId]);
      const unchanged = previous?.operationId === next.operationId && previous.status === next.status && previous.updatedAt === next.updatedAt
        && previous.current?.kind === next.current?.kind && previous.current?.directoryRef === next.current?.directoryRef
        && previous.current?.pages === next.current?.pages && previous.current?.entries === next.current?.entries;
      pacing.current = { operationId: next.operationId, delay: unchanged ? 2_000 : 150 };
      accept(next);
    } });
  const stepping = useIsMutating({ mutationKey: ['refresh-step', operationId] });
  const cancel = useMutation({ mutationFn: (id: string) => api.cancelRefresh(id), onSuccess: accept });
  const running = active(view);
  useEffect(() => {
    if (!operationId || !running || step.isPending || stepping || step.error || operation.error || cancel.isPending) return;
    const retryDelay = view?.retryAt ? Math.max(0, Date.parse(view.retryAt) - Date.now()) : 0;
    const timer = setTimeout(() => {
      // The source and automatic player folders can be waiting for the same operation.
      if (!client.isMutating({ mutationKey: ['refresh-step', operationId] })) step.mutate(operationId);
    }, Math.max(retryDelay, pacing.current.operationId === operationId ? pacing.current.delay : 150));
    return () => clearTimeout(timer);
  }, [client, operationId, running, step.isPending, step.error, operation.error, stepping, cancel.isPending, view?.updatedAt, view?.retryAt]);
  useEffect(() => {
    if (!view) return;
    if (active(view)) { watched.current.add(view.operationId); return; }
    if (!watched.current.delete(view.operationId)) return;
    if (view.status === 'failed') {
      void client.invalidateQueries({ queryKey: ['directory-status', view.instanceId] });
      return;
    }
    if (view.status !== 'completed') return;
    void invalidateListings(client, view);
    callback.current?.(view);
  }, [client, view, input.operationId]);
  return {
    view, waitingForListing: !!input.operationId && input.operationId === view?.operationId, active: running, preparing: !!operationId && !view, starting: start.isPending, cancelling: cancel.isPending,
    error: start.error ?? step.error ?? cancel.error ?? operation.error ?? current.error,
    start(scope: RefreshScope) {
      if (!input.instanceId) return;
      step.reset(); cancel.reset(); start.mutate({ instanceId: input.instanceId, scope });
    },
    cancel() { if (operationId) cancel.mutate(operationId); },
    retry() {
      step.reset(); cancel.reset(); start.reset();
      if (operationId) void operation.refetch(); else void current.refetch();
    }
  };
}

export function RefreshProgress({ operation, labels, reload, reauthorize }: {
  operation: ReturnType<typeof usePersistentRefresh>;
  labels?: Record<string, string> | undefined;
  reload?: (() => void) | undefined;
  reauthorize?: (() => void) | undefined;
}) {
  const value = operation.view;
  const interrupted = operation.waitingForListing && (value?.status === 'cancelled' || value?.status === 'superseded');
  const preparingFiles = value?.scope.kind === 'file-info';
  const updatingMetadata = value?.scope.kind === 'metadata';
  const needsAuth = value?.error?.sourceFault?.kind === 'needs_auth' || value?.failures.some(item => item.error.sourceFault?.kind === 'needs_auth');
  const waiting = operation.active && value?.retryAt && Date.parse(value.retryAt) > Date.now();
  const progress = value?.current?.progress;
  const waitingTitle = value?.error?.sourceFault?.kind === 'temporary'
    ? t("来源暂时请求失败，稍后从当前进度继续") : t("来源限流，等待后自动继续");
  const title = !value ? t("正在读取更新进度") : waiting ? waitingTitle
    : updatingMetadata ? value.status === 'queued' ? t("等待更新音乐资料")
      : value.status === 'running' ? t("正在重新获取音乐资料")
      : value.status === 'completed' ? t("音乐资料已更新")
      : value.status === 'cancelled' ? t("资料更新已取消")
      : value.status === 'superseded' ? t("资料更新已被较新的操作替代")
      : t("音乐资料更新失败，已保留上次成功内容")
    : value.status === 'queued' ? preparingFiles ? t("等待准备文件") : t("等待更新目录")
    : value.status === 'running' ? preparingFiles ? t("正在准备文件") : t("正在更新目录清单")
    : value.status === 'completed' ? preparingFiles ? (value.failures.length ? t("文件准备完成，部分目录仍需重试") : t("文件已准备"))
      : value.failures.length ? t("清单更新完成，部分目录保留上次内容") : t("清单已更新")
    : value.status === 'cancelled' ? preparingFiles ? t("文件准备已取消") : t("清单更新已取消")
    : value.status === 'superseded' ? t("准备任务已被较新的操作替代")
    : preparingFiles ? t("文件准备失败，请重试") : t("清单更新失败，已保留上次成功内容");
  return <>
    {(operation.active || operation.starting || operation.preparing || interrupted || value?.status === 'failed' || !!value?.failures.length) && <Alert className="feedback" showIcon
      type={value?.status === 'failed' ? 'error' : value?.failures.length ? 'warning' : value?.status === 'completed' ? 'success' : 'info'}
      title={operation.starting ? t("正在开始更新") : title}
      description={value && <>
        {value.current && !progress && operation.active && <div>{t('已处理 {{count, number}} 项', { count: value.current.entries })}</div>}
        {progress && <div>{t("已处理")} {progress.completed.toLocaleString(currentLanguage())} / {progress.total.toLocaleString(currentLanguage())} {t(progress.unit)}
          <Progress size="small" percent={progress.total ? Math.floor(progress.completed / progress.total * 100) : 100} status={waiting ? 'normal' : operation.active ? 'active' : 'normal'} />
        </div>}
        {waiting && <div>{t("预计 {{value0}} 继续，可关闭页面。", { value0: new Date(value.retryAt!).toLocaleTimeString(currentLanguage()) })}</div>}
        {value.current?.statistics && value.status !== 'completed' && <Space wrap>{Object.entries(labels ?? {}).flatMap(([key, label]) => {
          const count = value.current?.statistics?.[key]; return count === undefined ? [] : [<Typography.Text key={key}>{t(label)}: {count}</Typography.Text>];
        })}</Space>}
        {value.error && <div role="alert">{messageText(value.error.sourceFault ?? value.error)}</div>}
        {value.failures.length > 0 && <div role="alert">{t('{{count, number}} 个目录失败：{{reason}}', { count: value.failures.length, reason: [...new Set(value.failures.map(item => messageText(item.error.sourceFault ?? item.error)))].join('; ') })}</div>}
      </>}
      action={operation.active ? <Button size="small" loading={operation.cancelling} onClick={operation.cancel}>{preparingFiles ? t("取消准备") : t("取消刷新")}</Button>
        : needsAuth && reauthorize ? <Button size="small" onClick={reauthorize}>{t("重新授权")}</Button>
        : value && value.status !== 'completed' && reload ? <Button size="small" loading={operation.starting} onClick={reload}>{preparingFiles ? t("重新准备文件") : updatingMetadata ? t("重新获取音乐资料") : t("重新读取目录")}</Button> : undefined} />}
    <Failure error={operation.error} retry={operation.retry} reauthorize={reauthorize} />
  </>;
}
