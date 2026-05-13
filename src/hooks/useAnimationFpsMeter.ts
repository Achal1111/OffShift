import { useEffect, useRef, useState } from 'react';

/**
 * Lightweight rAF-derived FPS estimator for validating main-thread responsiveness.
 */
export function useAnimationFpsMeter(): number | null {
  const [fps, setFps] = useState<number | null>(null);
  const frameRef = useRef(0);
  const lastRef = useRef(performance.now());
  const accRef = useRef(0);
  const rafRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    const tick = (now: number): void => {
      if (!alive) return;
      const dt = now - lastRef.current;
      lastRef.current = now;
      frameRef.current += 1;
      accRef.current += dt;
      if (accRef.current >= 500) {
        const inst = (frameRef.current / accRef.current) * 1000;
        setFps(Math.round(inst * 10) / 10);
        frameRef.current = 0;
        accRef.current = 0;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return (): void => {
      alive = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return fps;
}
