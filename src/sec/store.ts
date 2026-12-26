/** Keeps what was read from filings. Filed documents never change, so most entries never expire. */
export interface Store {
  get<T>(key: string): Promise<{ value: T; savedAt: number } | null>;
  put(key: string, value: unknown): Promise<void>;
}

export function memoryStore(): Store {
  const entries = new Map<string, { value: unknown; savedAt: number }>();
  return {
    async get<T>(key: string) {
      return (entries.get(key) as { value: T; savedAt: number } | undefined) ?? null;
    },
    async put(key, value) {
      entries.set(key, { value, savedAt: Date.now() });
    },
  };
}
