/**
 * Minimal browser globals for tests running in Node: window events, localStorage, navigator.onLine
 * and IndexedDB (fake-indexeddb). Files that run in jsdom (`@vitest-environment jsdom`) keep jsdom's
 * own window / storage. Each test file gets a fresh module graph from Vitest.
 */
import 'fake-indexeddb/auto';

class MemoryStorage {
  constructor() { this.map = new Map(); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

if (typeof window === 'undefined') {
  const events = new EventTarget();
  globalThis.window = globalThis;
  globalThis.addEventListener = events.addEventListener.bind(events);
  globalThis.removeEventListener = events.removeEventListener.bind(events);
  globalThis.dispatchEvent = events.dispatchEvent.bind(events);
  globalThis.localStorage = new MemoryStorage();
  globalThis.sessionStorage = new MemoryStorage();
  if (!globalThis.navigator?.onLine) {
    Object.defineProperty(globalThis, 'navigator', { value: { ...(globalThis.navigator || {}), onLine: true }, configurable: true });
  }
}
