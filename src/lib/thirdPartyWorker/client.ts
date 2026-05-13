import ThirdPartyRunner from '../../workers/thirdPartyRunner.worker.ts?worker';

import { ThirdPartyWorkerRpcError } from './errors';
import type {
  CallGlobalInbound,
  FetchJsonInbound,
  FetchJsonWorkerInit,
  ImportScriptsInbound,
  ThirdPartyInboundMessage,
  WorkerErrorCode,
} from './protocol';
import { isOutboundMessage } from './protocol';

type InboundBody =
  | Omit<ImportScriptsInbound, 'id'>
  | Omit<CallGlobalInbound, 'id'>
  | Omit<FetchJsonInbound, 'id'>;

function createRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return crypto.randomUUID();
    }
  } catch {
    /* ignore */
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
}

export type RpcCallOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type ThirdPartyWorkerClientOptions = RpcCallOptions;

export type ThirdPartyWorkerClient = {
  loadScripts(urls: readonly string[], options?: RpcCallOptions): Promise<void>;
  callGlobal<T = unknown>(
    path: string,
    args?: readonly unknown[],
    options?: RpcCallOptions,
  ): Promise<T>;
  fetchJson<T = unknown>(
    url: string,
    init?: FetchJsonWorkerInit,
    options?: RpcCallOptions,
  ): Promise<T>;
  terminate(): void;
};

type Pending = {
  finish: () => void;
  resolveValue: (value: unknown) => void;
  rejectReason: (reason: Error) => void;
};

function composeAbortSignals(
  ...signals: (AbortSignal | undefined | null)[]
): AbortSignal | undefined {
  const defined = signals.filter((s): s is AbortSignal => Boolean(s));
  if (!defined.length) return undefined;
  if (defined.length === 1) return defined[0];

  type AbortSignalCtor = typeof AbortSignal;
  type AnySignal = AbortSignalCtor & {
    any?: (...signals: AbortSignal[]) => AbortSignal;
  };

  const anyFn = (AbortSignal as AnySignal).any;
  if (typeof anyFn === 'function') {
    return anyFn.call(AbortSignal, ...defined);
  }

  const controller = new AbortController();
  const forward = (): void => {
    controller.abort();
  };
  for (const sig of defined) {
    if (sig.aborted) {
      forward();
      return controller.signal;
    }
    sig.addEventListener('abort', forward, { once: true });
  }
  return controller.signal;
}

function rpcFail(
  reason: ThirdPartyWorkerRpcError['reason'],
  opts: {
    message: string;
    workerCode?: WorkerErrorCode;
    cause?: unknown;
  },
): ThirdPartyWorkerRpcError {
  return new ThirdPartyWorkerRpcError({
    reason,
    message: opts.message,
    workerCode: opts.workerCode,
    cause: opts.cause,
  });
}

export function createThirdPartyWorker(
  defaults: ThirdPartyWorkerClientOptions = {},
): ThirdPartyWorkerClient {
  const runner = new ThirdPartyRunner();
  const inbox = new Map<string, Pending>();
  const scriptsLoadedLocally = new Set<string>();

  function finalize(id: string): Pending | undefined {
    const pending = inbox.get(id);
    if (!pending) return undefined;
    inbox.delete(id);
    pending.finish();
    return pending;
  }

  function rejectInflight(reason: ThirdPartyWorkerRpcError): void {
    for (const id of [...inbox.keys()]) {
      const pending = inbox.get(id);
      if (!pending) continue;
      inbox.delete(id);
      pending.finish();
      pending.rejectReason(reason);
    }
  }

  runner.addEventListener('message', (ev: MessageEvent<unknown>) => {
    const data = ev.data;
    if (!isOutboundMessage(data)) return;

    if (data.ok === false) {
      const pending = finalize(data.id);
      if (!pending) return;
      pending.rejectReason(
        rpcFail('task_error', {
          message: data.error,
          workerCode: data.code,
        }),
      );
      return;
    }

    const pending = finalize(data.id);
    if (!pending) return;
    pending.resolveValue(data.result);
  });

  runner.addEventListener('error', (ev) => {
    rejectInflight(
      rpcFail('worker_error', {
        message: ev.message || 'Dedicated worker crashed',
      }),
    );
  });

  runner.addEventListener('messageerror', () => {
    rejectInflight(
      rpcFail('worker_error', {
        message: 'Message failed structured clone',
      }),
    );
  });

  function relay(body: InboundBody, rpc: RpcCallOptions): Promise<unknown> {
    const id = createRequestId();
    const msg = { ...body, id } satisfies ThirdPartyInboundMessage;

    let abortListener: ((this: AbortSignal, ev: Event) => void) | undefined;
    let timer: ReturnType<typeof globalThis.setTimeout> | undefined;

    const stopWatching = (): void => {
      if (timer !== undefined) {
        globalThis.clearTimeout(timer);
        timer = undefined;
      }
      if (abortListener && mergedSignalForCleanup) {
        mergedSignalForCleanup.removeEventListener('abort', abortListener);
      }
      abortListener = undefined;
      mergedSignalForCleanup = undefined;
    };

    let mergedSignalForCleanup: AbortSignal | undefined;

    let settled = false;
    const bail = (): void => {
      if (settled) return;
      settled = true;
      stopWatching();
      inbox.delete(id);
    };

    const timeoutCandidate = rpc.timeoutMs ?? defaults.timeoutMs;
    const hasTimeoutGate =
      typeof timeoutCandidate === 'number'
      && Number.isFinite(timeoutCandidate)
      && timeoutCandidate >= 0;
    const timeoutMs = hasTimeoutGate ? timeoutCandidate! : undefined;

    return new Promise<unknown>((resolve, reject) => {
      const mergedSignal = composeAbortSignals(defaults.signal, rpc.signal);
      mergedSignalForCleanup = mergedSignal;

      if (mergedSignal?.aborted) {
        bail();
        reject(
          rpcFail('aborted', { message: 'RPC aborted before dispatch' }),
        );
        return;
      }

      inbox.set(id, {
        finish: stopWatching,
        resolveValue(value: unknown): void {
          if (settled) return;
          settled = true;
          stopWatching();
          resolve(value);
        },
        rejectReason(reason: Error): void {
          if (settled) return;
          settled = true;
          stopWatching();
          reject(reason);
        },
      });

      const failLocal = (err: ThirdPartyWorkerRpcError): void => {
        const pending = inbox.get(id);
        if (!pending) return;
        inbox.delete(id);
        pending.finish();
        pending.rejectReason(err);
      };

      if (mergedSignal) {
        abortListener = (): void => {
          failLocal(rpcFail('aborted', { message: 'RPC aborted' }));
        };
        mergedSignal.addEventListener('abort', abortListener, { once: true });
      }

      if (timeoutMs !== undefined) {
        if (timeoutMs === 0) {
          failLocal(
            rpcFail('timed_out', { message: 'RPC timed out before dispatch' }),
          );
          return;
        }
        timer = globalThis.setTimeout(() => {
          failLocal(rpcFail('timed_out', { message: 'RPC timed out' }));
        }, timeoutMs);
      }

      runner.postMessage(msg);
    });
  }

  return {
    async loadScripts(
      urls: readonly string[],
      rpc?: RpcCallOptions,
    ): Promise<void> {
      const missing = urls.filter((u) => !scriptsLoadedLocally.has(u));
      if (!missing.length) return;
      await relay({ type: 'import_scripts', urls: missing }, rpc ?? {});
      for (const u of missing) scriptsLoadedLocally.add(u);
    },

    callGlobal<T = unknown>(
      path: string,
      args?: readonly unknown[],
      rpc?: RpcCallOptions,
    ): Promise<T> {
      return relay(
        { type: 'call_global', path, args: [...(args ?? [])] },
        rpc ?? {},
      ) as Promise<T>;
    },

    fetchJson<T = unknown>(
      url: string,
      init?: FetchJsonWorkerInit,
      rpc?: RpcCallOptions,
    ): Promise<T> {
      return relay({ type: 'fetch_json', url, init }, rpc ?? {}) as Promise<T>;
    },

    terminate(): void {
      scriptsLoadedLocally.clear();
      rejectInflight(rpcFail('terminated', { message: 'Worker terminated' }));
      runner.terminate();
    },
  };
}
