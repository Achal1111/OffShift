/**
 * Example third-party-style script: exposes a function on the worker global.
 * Loaded via importScripts from the dedicated worker (not on the main thread).
 */
self.runHeavy = function runHeavy(iterations) {
  let x = 0;
  for (let i = 0; i < iterations; i += 1) {
    x += Math.sqrt(i);
  }
  return x;
};

self.getWorkerLibVersion = function getWorkerLibVersion() {
  return 'heavy-math@1.0.0';
};
