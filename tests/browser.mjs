// The few browser features the core modules use, for running them in Node.
import { readFile } from 'node:fs/promises';

const saved = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => saved.get(k) ?? null,
    setItem: (k, v) => void saved.set(k, String(v)),
    removeItem: (k) => void saved.delete(k),
    key: (i) => [...saved.keys()][i] ?? null,
    get length() { return saved.size; },
  },
});

/** Data files are read from disk instead of over the network. */
globalThis.fetch = async (url) => {
  const body = await readFile(new URL(url)).catch(() => undefined);
  return { ok: body !== undefined, json: async () => JSON.parse(body), text: async () => body.toString() };
};
globalThis.requestAnimationFrame = (f) => setTimeout(f, 0);
globalThis.cancelAnimationFrame = clearTimeout;
