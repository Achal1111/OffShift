import { useCallback, useEffect, useState } from 'react';
import { useAnimationFpsMeter } from './hooks/useAnimationFpsMeter';
import { useThirdPartyWorker } from './hooks/useThirdPartyWorker';
import './App.css';

const DEMO_SCRIPT_URL = `${import.meta.env.BASE_URL}worker-libs/heavy-math.js`;
const DEMO_ITERATIONS = 35_000_000;

function runHeavyOnMain(iterations: number): number {
  let x = 0;
  for (let i = 0; i < iterations; i += 1) {
    x += Math.sqrt(i);
  }
  return x;
}

function App() {
  const worker = useThirdPartyWorker();
  const fps = useAnimationFpsMeter();
  const [ready, setReady] = useState(false);
  const [lastLog, setLastLog] = useState<string>('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await worker.loadScripts([DEMO_SCRIPT_URL]);
        const v = await worker.callGlobal<string>('getWorkerLibVersion');
        if (!cancelled) {
          setReady(true);
          setLastLog(`Loaded worker script (${v}).`);
        }
      } catch (e) {
        if (!cancelled) {
          setLastLog(
            e instanceof Error ? e.message : 'Failed to load worker scripts.',
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [worker]);

  const runOnMain = useCallback(async () => {
    setBusy(true);
    await new Promise<void>((resolve) => {
      queueMicrotask(resolve);
    });
    const start = performance.now();
    const result = runHeavyOnMain(DEMO_ITERATIONS);
    const ms = Math.round(performance.now() - start);
    setLastLog(`Main thread: done in ${ms} ms, checksum ${result.toFixed(2)}`);
    setBusy(false);
  }, []);

  const runInWorker = useCallback(async () => {
    setBusy(true);
    const start = performance.now();
    try {
      const result = await worker.callGlobal<number>('runHeavy', [
        DEMO_ITERATIONS,
      ]);
      const ms = Math.round(performance.now() - start);
      setLastLog(
        `Worker: done in ${ms} ms (main stayed responsive), checksum ${result.toFixed(2)}`,
      );
    } catch (e) {
      setLastLog(e instanceof Error ? e.message : 'Worker run failed');
    }
    setBusy(false);
  }, [worker]);

  const millionsLabel = Math.round(DEMO_ITERATIONS / 1e6);

  return (
    <div className="page">
      <header className="header">
        <h1>Third-party scripts in a Web Worker</h1>
        <p className="sub">
          Heavy work runs off the main thread so layout, paint, and input stay
          smooth. DOM-only tags (pixels, GTM injections) still need the main
          thread or a different integration.
        </p>
      </header>

      <section className="panel">
        <div className="metrics">
          <span className="pill">
            Main-thread FPS (approx):{' '}
            <strong>{fps === null ? '…' : fps}</strong>
          </span>
          <span className={`pill ${ready ? 'ok' : ''}`}>
            Worker script: <strong>{ready ? 'ready' : 'loading…'}</strong>
          </span>
        </div>

        <div className="actions">
          <button type="button" disabled={busy} onClick={runOnMain}>
            Block main thread (~{millionsLabel}M sqrt loop)
          </button>
          <button type="button" disabled={busy || !ready} onClick={runInWorker}>
            Same work in worker
          </button>
        </div>

        <p className="log" role="status">
          {lastLog || 'Use the buttons and watch FPS while work runs.'}
        </p>
      </section>

      <section className="panel code-hint">
        <h2>How to wire your own scripts</h2>
        <ol>
          <li>
            Host script URLs that are valid for <code>importScripts</code>{' '}
            (CORS when cross-origin).
          </li>
          <li>
            Call <code>loadScripts([&apos;https://cdn.example.com/vendor.js&apos;])</code>
            .
          </li>
          <li>
            Invoke globals with{' '}
            <code>callGlobal(&apos;publisher.track&apos;, [payload])</code>.
          </li>
          <li>
            Prefer <code>fetchJson</code> for analytics/event APIs instead of{' '}
            <code>sendBeacon</code> on the main thread when response handling can
            live in the worker.
          </li>
        </ol>
      </section>
    </div>
  );
}

export default App;
