import type { Context, Json, Outcome, PluginFault } from './index';

export class SourceFailure extends Error {
  constructor(readonly fault: PluginFault) { super(fault.message); }
}

export function fail(kind: PluginFault['kind'], message: string, translation?: PluginFault['translation']): never {
  throw new SourceFailure({ kind, message, ...(translation ? { translation } : {}) });
}

/** The service and the plugin run from different bundles, so class identity is not shared. */
export function faultOf(error: unknown): PluginFault | undefined {
  if (error instanceof Error && 'fault' in error && error.fault && typeof error.fault === 'object' &&
      'kind' in error.fault && 'message' in error.fault) return error.fault as PluginFault;
}

export function rateLimited(message: string, response?: Response): never {
  const header = response?.headers.get('retry-after');
  const seconds = !header ? NaN : /^\d+(?:\.\d+)?$/.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
  throw new SourceFailure({ kind: 'rate_limited', message,
    ...(Number.isFinite(seconds) && seconds >= 0 ? { retryAfterSeconds: Math.ceil(seconds) } : {}) });
}

/** Create a fresh client per call. A confirmed credential change survives a later I/O failure. */
export function sourceRunner<C extends { state: Json; changed: boolean }>(create: (ctx: Context) => C, unavailable: string) {
  return async function run<T>(ctx: Context, operation: (client: C) => Promise<T>): Promise<Outcome<T>> {
    let client: C | undefined;
    let result: Outcome<T>;
    try {
      ctx.signal.throwIfAborted();
      client = create(ctx);
      result = { ok: true, value: await operation(client) };
    } catch (error) {
      result = { ok: false, error: faultOf(error) ?? { kind: 'temporary', message: unavailable } };
    }
    ctx.signal.throwIfAborted();
    if (client?.changed) result.nextPrivateState = client.state;
    return result;
  };
}
