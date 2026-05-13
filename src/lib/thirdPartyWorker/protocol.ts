/**
 * Shared RPC contract between main thread client and runner worker.
 * Keep this module importable from both without pulling in worker bundles.
 */

export type ImportScriptsInbound = {
  type: 'import_scripts';
  id: string;
  urls: readonly string[];
};

export type CallGlobalInbound = {
  type: 'call_global';
  id: string;
  path: string;
  args: unknown[];
};

export type FetchJsonInbound = {
  type: 'fetch_json';
  id: string;
  url: string;
  init?: FetchJsonWorkerInit;
};

/**
 * Structured-clone-safe subset of RequestInit suitable for worker postMessage.
 * Avoid passing DOM Request/ReadableStream-bearing bodies unless you clone carefully.
 */
export type FetchJsonWorkerInit = Omit<
  RequestInit,
  'signal' | 'window' | 'priority'
>;

export type ThirdPartyInboundMessage =
  | ImportScriptsInbound
  | CallGlobalInbound
  | FetchJsonInbound;

export type ThirdPartyOutboundSuccess<T = unknown> = {
  id: string;
  ok: true;
  result?: T;
};

export type ThirdPartyOutboundFailure = {
  id: string;
  ok: false;
  error: string;
  /** Optional coarse category for callers / telemetry */
  code?: WorkerErrorCode;
};

export type ThirdPartyOutboundMessage =
  | ThirdPartyOutboundSuccess
  | ThirdPartyOutboundFailure;

export type WorkerErrorCode =
  | 'invalid_message'
  | 'unsupported_message'
  | 'task_failed'
  | 'fetch_failed';

export function isInboundMessage(
  value: unknown,
): value is ThirdPartyInboundMessage {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  const id = rec.id;
  const type = rec.type;
  if (typeof id !== 'string' || id.length === 0) return false;
  if (type === 'import_scripts') {
    return Array.isArray(rec.urls) && rec.urls.every((u) => typeof u === 'string');
  }
  if (type === 'call_global') {
    return (
      typeof rec.path === 'string' &&
      rec.path.length > 0 &&
      Array.isArray(rec.args)
    );
  }
  if (type === 'fetch_json') {
    return typeof rec.url === 'string' && rec.url.length > 0;
  }
  return false;
}

export function isOutboundMessage(
  value: unknown,
): value is ThirdPartyOutboundMessage {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  if (typeof rec.id !== 'string') return false;
  if (rec.ok === true) return true;
  if (rec.ok === false && typeof rec.error === 'string') return true;
  return false;
}
