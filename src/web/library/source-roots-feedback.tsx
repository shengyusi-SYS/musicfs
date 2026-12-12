import type { Api } from '../api';
import type { SourceInstance } from '../../contracts/management';
import { Failure } from '../components/feedback';
import { pendingRefreshId, RefreshProgress, usePersistentRefresh } from './refresh';

type Props = { api: Api; reload(): void; instances: SourceInstance[]; login(instance: SourceInstance): void };
export function SourceRootsFeedback({ error, ...props }: Props & { error: Error | null }) {
  const pending = pendingRefreshId(error);
  return pending ? <PendingRoots key={pending} {...props} operationId={pending} /> : <Failure error={error} retry={props.reload} />;
}
function PendingRoots({ api, operationId, reload, instances, login }: Props & { operationId: string }) {
  const refresh = usePersistentRefresh(api, { operationId });
  const instance = instances.find(item => item.id === refresh.view?.instanceId);
  return <RefreshProgress operation={refresh} reload={reload} reauthorize={instance && (() => login(instance))} />;
}
