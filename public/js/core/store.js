// Small persistent state: signals mirrored to localStorage.
import { effect, signal } from '../lib.js';

const PREFIX = 'tabiya.';

/** Running on this computer, rather than opened from a website. */
export const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname);

const known = new Set();

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** A signal that remembers its value between visits. Objects are merged over the default. */
export function persistent(key, fallback) {
  known.add(key);
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const load = () => {
    const saved = read(key, fallback);
    return plain(fallback) && plain(saved) ? { ...fallback, ...saved } : saved;
  };
  const state = signal(load());
  // Follow changes made in another tab, erasing included, so that the older tab does not write over them.
  globalThis.addEventListener?.('storage', (e) => {
    if (e.key === PREFIX + key) state.value = load();
  });
  let first = true;
  effect(() => {
    const value = state.value;
    if (first) return void (first = false);
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch (err) {
      console.warn('Could not save', key, err);
    }
  });
  return state;
}

export const patch = (state, changes) => void (state.value = { ...state.value, ...changes });

/** All saved data as one object, for the backup file. */
export function exportAll() {
  const data = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key.startsWith(PREFIX)) data[key.slice(PREFIX.length)] = JSON.parse(localStorage.getItem(key));
  }
  return { app: 'tabiya', version: 1, savedAt: new Date().toISOString(), data };
}

export function importAll(backup) {
  if (backup?.app !== 'tabiya' || typeof backup.data !== 'object') throw new Error('This is not a Tabiya backup file.');
  for (const [key, value] of Object.entries(backup.data)) {
    if (known.has(key)) localStorage.setItem(PREFIX + key, JSON.stringify(value));
  }
}

export function clearAll() {
  for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
}

/** Settings shared by every view. */
export const settings = persistent('settings', {
  theme: 'system', // system | light | dark
  look: 2, // see index.html
  board: 'wood',
  pieces: 'cburnett',
  coordinates: true,
  animation: true,
  sound: true,
  engine: 'full', // full | lite
  threads: 0, // 0 = automatic
  hash: 128,
  lines: 3,
  arrows: 'best', // best | all | off
});
