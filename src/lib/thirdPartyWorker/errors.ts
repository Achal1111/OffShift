import type { WorkerErrorCode } from './protocol';

export type ThirdPartyWorkerFailureReason =
  | 'aborted'
  | 'timed_out'
  | 'terminated'
  | 'worker_error'
  | 'task_error';

/** Rich error surfaced by the typed client wrapper */
export class ThirdPartyWorkerRpcError extends Error {
  declare readonly cause?: unknown;
  declare readonly workerCode?: WorkerErrorCode;
  readonly reason: ThirdPartyWorkerFailureReason;

  constructor(opts: {
    message: string;
    reason: ThirdPartyWorkerFailureReason;
    workerCode?: WorkerErrorCode;
    cause?: unknown;
  }) {
    super(opts.message, opts.cause ? { cause: opts.cause } : undefined);
    this.name = 'ThirdPartyWorkerRpcError';
    this.reason = opts.reason;
    this.workerCode = opts.workerCode;
  }
}
