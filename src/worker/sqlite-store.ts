import type { Store } from "../sec/store.ts";

/** A row holds at most 2 MB, and some characters take three bytes. */
const CHUNK = 500_000;

/** Keeps parsed filings in a Durable Object's own database. */
export function sqliteStore(storage: DurableObjectStorage): Store {
  const { sql } = storage;
  sql.exec(
    "CREATE TABLE IF NOT EXISTS entries (key TEXT, part INTEGER, value TEXT, saved_at INTEGER, PRIMARY KEY (key, part))",
  );
  return {
    async get<T>(key: string) {
      const rows = sql
        .exec<{ value: string; saved_at: number }>(
          "SELECT value, saved_at FROM entries WHERE key = ? ORDER BY part",
          key,
        )
        .toArray();
      if (!rows.length) return null;
      return { value: JSON.parse(rows.map((row) => row.value).join("")) as T, savedAt: rows[0]!.saved_at };
    },
    async put(key, value) {
      const text = JSON.stringify(value);
      const now = Date.now();
      storage.transactionSync(() => {
        sql.exec("DELETE FROM entries WHERE key = ?", key);
        for (let part = 0; part * CHUNK < text.length; part++) {
          sql.exec(
            "INSERT INTO entries VALUES (?, ?, ?, ?)",
            key,
            part,
            text.slice(part * CHUNK, (part + 1) * CHUNK),
            now,
          );
        }
      });
    },
  };
}
