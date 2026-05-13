# Offshift — third-party workloads in Web Workers

This repository is a **React + TypeScript** application scaffolded with **Vite**. The product goal is **not** to reinvent React tooling—it is to show a **maintainable way to offload third-party scripts and RPC-style tasks to a Dedicated Web Worker**, so expensive JavaScript **does not block the browser’s main thread** (layout, paint, input handling, React reconciliation).

---

## Problem we solve

Heavy vendor code running on the **main thread** shows up as jank (dropped frames, sluggish buttons, sluggish routing). Networking or CPU work that does **not need the DOM** is a strong candidate for a worker. Moving that work preserves **smooth UI** without throwing away ecosystems that ship as globals or CDN scripts.

Workers do **not** share the DOM. Anything that genuinely needs **`window`, `document`, or tag injection must still run on the main thread.** This stack is oriented toward **analytics-style APIs, parsers, cryptography, transformations, batched computations,** and **`importScripts`–friendly bundles** as long as they only rely on **`self`/`globalThis` in worker scope**.

---

## What this project does (high level)

1. **`thirdPartyRunner` worker**  
   Loads third-party-compatible scripts via **`importScripts`**, invokes functions exposed on **`self`**, and performs **`fetch` + JSON parsing**—all **off the UI thread**.

2. **Serialized task queue inside the worker**  
   Incoming operations are queued and run **one at a time**. That avoids overlapping **`importScripts` / vendor mutations** and makes behavior **predictable** when many calls arrive quickly.

3. **Typed RPC client (`createThirdPartyWorker`)**  
   The main thread talks to the worker via a small **Promise-based RPC** (`loadScripts`, `callGlobal`, `fetchJson`) with **timeouts**, **`AbortSignal` composition**, **`messageerror` / crash handling**, and a **thin local dedupe cache** so repeated **`loadScripts` URLs skip redundant round-trips**.

4. **`useThirdPartyWorker` hook**  
   Wires worker **lifecycle**: one client per mounted subscriber, **`terminate`** on unmount (including Strict Mode double-mount semantics in development).

5. **Demo UI (`App.tsx`)**  
   Compares **blocking the main thread** with the **same arithmetic loop inside the worker**, while a simple **FPS-style meter** (animation frame deltas) illustrates **main-thread responsiveness**.

---

## Architecture (folders and responsibilities)

| Area | Purpose |
| --- | --- |
| `src/lib/thirdPartyWorker/protocol.ts` | Shared **message shapes**, **validated guards** (`isInboundMessage`, `isOutboundMessage`), and **`FetchJsonWorkerInit`** (structured-clone–friendly subset of `RequestInit`). |
| `src/lib/thirdPartyWorker/errors.ts` | **`ThirdPartyWorkerRpcError`** with **reason codes** mapped to lifecycle (aborted, timeout, terminated, worker crash, task failure). |
| `src/lib/thirdPartyWorker/client.ts` | **`createThirdPartyWorker`**, pending RPC map, **abort/timeout watchers**, flushing in-flight rejects on **`terminate`/`error`/`messageerror`**. |
| `src/lib/thirdPartyWorker/index.ts` | **Public barrel** for clean imports from app code. |
| `src/workers/thirdPartyRunner.worker.ts` | Bundled **`DedicatedWorker`** entry: **`importScripts` batching**, **call by dotted path**, **`fetch_json`**. |
| `src/hooks/useThirdPartyWorker.ts` | React **lifecycle-safe** facade over **`createThirdPartyWorker`**. |
| `src/hooks/useAnimationFpsMeter.ts` | Lightweight **`requestAnimationFrame` FPS estimate** used by the demo. |
| `public/worker-libs/heavy-math.js` | Example **vendor globals** consumed through **`importScripts`**. |

---

## How to use it in your code

### Create a client

```typescript
import { createThirdPartyWorker } from './lib/thirdPartyWorker';

const sdk = createThirdPartyWorker({
  signal: abortController.signal,
  timeoutMs: 30_000,
});
```

Defaults apply to individual RPC calls unless overridden per method.

### Load scripts (`importScripts`)

```typescript
await sdk.loadScripts(
  [`${import.meta.env.BASE_URL}worker-libs/heavy-math.js`],
  { timeoutMs: 10_000 },
);
```

URLs must comply with **`importScripts` semantics** (often **same-origin**, or remote hosts that send permissive **CORS** headers for script loading).

### Call a vendor global by path

```typescript
const sum = await sdk.callGlobal<number>('runHeavy', [35_000_000]);
```

Dot paths resolve against **`self` in the worker** (e.g. `vendor.lib.track`).

### Fetch JSON inside the worker

```typescript
const data = await sdk.fetchJson<SomeDto>('https://api.example.com/event', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ event: 'page_view' }),
});
```

Prefer this when **`RequestInit`** is structured-clone–safe (**no DOM-only objects**, avoid non-transferable payloads unless you know they survive **`postMessage` cloning**).

### React hook

```typescript
const sdk = useThirdPartyWorker({ timeoutMs: 15_000 });
```

Worker **`terminate`** runs on hook cleanup. **`options`** are honored when the client is **first created** for that mount sequence; change behavior by lifting state or forcing remount intentionally if you truly need shifting defaults mid-session.

---

## Demo flow (what happens when you run the app)

1. On boot, the app **`loadScripts`** the sample **`heavy-math.js`** and reads **`getWorkerLibVersion`** to confirm readiness.
2. **“Block main thread”** runs a large tight loop synchronously—it **drops the FPS meter** visibly.
3. **“Same work in worker”** runs **`runHeavy` via RPC**—the meter stays **steady** because the heavy loop executes in **`thirdPartyRunner`**, not React’s runtime thread.

---

## Commands

```bash
npm install      # Install dependencies
npm run dev      # Start Vite dev server (hot reload)
npm run build    # Typecheck + production bundle
npm run preview  # Preview production build locally
```

---
