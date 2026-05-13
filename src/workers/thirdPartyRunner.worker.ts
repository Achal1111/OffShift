/// <reference lib="webworker" />

import {
  isInboundMessage,
  type ThirdPartyInboundMessage,
  type ThirdPartyOutboundMessage,
  type WorkerErrorCode,
} from '../lib/thirdPartyWorker/protocol';

const ctx = self as DedicatedWorkerGlobalScope;

const importedScripts = new Set<string>();

type AsyncJob = () => Promise<void>;

const pendingJobs: AsyncJob[] = [];
let serializedTail: Promise<void> = Promise.resolve();

function enqueue(job: AsyncJob): void {
  pendingJobs.push(job);
  serializedTail = serializedTail
    .then(async () => {
      const next = pendingJobs.shift();
      if (next) await next();
    })
    .catch(async () => {
      const next = pendingJobs.shift();
      if (next) await next();
    });
}

function splitPath(path: string): string[] {
  if (!path.trim()) return [];
  return path.split('.').filter(Boolean);
}

function resolvePath(globalObj: WorkerGlobalScope, path: string): unknown {
  let cur: unknown = globalObj as unknown as Record<string, unknown>;
  for (const p of splitPath(path)) {
    if (cur === null || cur === undefined) {
      throw new Error(`Cannot read "${p}" from ${path}`);
    }
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

function fail(
  msg: ThirdPartyInboundMessage,
  message: string,
  code: WorkerErrorCode = 'task_failed',
): ThirdPartyOutboundMessage {
  return { id: msg.id, ok: false, error: message, code };
}

function ok<T>(
  msg: ThirdPartyInboundMessage,
  result?: T,
): ThirdPartyOutboundMessage {
  return { id: msg.id, ok: true, result };
}

async function handleInbound(msg: ThirdPartyInboundMessage): Promise<void> {
  try {
    if (msg.type === 'import_scripts') {
      const toLoad = msg.urls.filter((u) => !importedScripts.has(u));
      if (toLoad.length) {
        ctx.importScripts(...toLoad);
        for (const u of toLoad) importedScripts.add(u);
      }
      ctx.postMessage(ok(msg));
      return;
    }

    if (msg.type === 'call_global') {
      const target = resolvePath(ctx, msg.path);
      if (typeof target !== 'function') {
        ctx.postMessage(fail(msg, `Not a function: ${msg.path}`));
        return;
      }
      const raw = (
        target as (...a: unknown[]) => unknown
      ).apply(ctx, msg.args);
      const settled = raw instanceof Promise ? await raw : raw;
      ctx.postMessage(ok(msg, settled));
      return;
    }

    if (msg.type === 'fetch_json') {
      let res: Response;
      try {
        res = await fetch(msg.url, msg.init as RequestInit);
      } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        ctx.postMessage(fail(msg, `Network error: ${text}`, 'fetch_failed'));
        return;
      }
      if (!res.ok) {
        ctx.postMessage(
          fail(msg, `HTTP ${res.status} ${res.statusText}`, 'fetch_failed'),
        );
        return;
      }
      try {
        const parsed: unknown = await res.json();
        ctx.postMessage(ok(msg, parsed));
      } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        ctx.postMessage(fail(msg, `Invalid JSON: ${text}`, 'fetch_failed'));
      }
      return;
    }

    ctx.postMessage(
      fail(
        msg,
        `Unsupported task: ${(msg as { type?: unknown }).type ?? 'unknown'}`,
        'unsupported_message',
      ),
    );
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    ctx.postMessage(fail(msg, text));
  }
}

ctx.addEventListener('message', (event: MessageEvent<unknown>) => {
  const inbound = event.data;
  if (!isInboundMessage(inbound)) {
    return;
  }

  enqueue(() => handleInbound(inbound));
});
