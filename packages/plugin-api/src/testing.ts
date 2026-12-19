import type { Json, PluginCache } from './index';

/** One in-memory instance for offline tests. Mutate values to simulate expiry or a missing asset. */
export function memoryCache() {
  const values = new Map<string, { value: Json; expiresAt?: number }>();
  const read = (key: string) => {
    const saved = values.get(key);
    if (saved && (saved.expiresAt === undefined || saved.expiresAt > Date.now())) return structuredClone(saved.value);
  };
  const write = (key: string, value: Json, expiresAt?: number) => {
    values.set(key, { value: structuredClone(value), ...(expiresAt === undefined ? {} : { expiresAt }) });
  };
  const cache: PluginCache = {
    async get(key) { return read(key); },
    async getMany(keys) { return keys.map(read); },
    async put(key, value, options) { write(key, value, options?.expiresAt); },
    async putMany(items) { for (const item of items) write(item.key, item.value, item.expiresAt); },
    async putIfAbsent(key, value) {
      // No await between the read and write, even for simultaneous opens.
      const prior = read(key);
      if (prior !== undefined) return prior;
      write(key, value);
      return value;
    }
  };
  return { ...cache, values };
}
