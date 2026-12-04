import type { DbSnapshot, OpenkkDbPort } from "@rubydogjp/openkk-engine";

import { createSqlDbPort } from "../sql/sql-db-port.js";
import { runMigrations } from "../sql/migrate.js";
import type { SqlDb } from "../sql/sql-db.js";
import { initializeSqliteWasm } from "./book-database.js";

export type MemoryDb = { db: OpenkkDbPort; close(): void };

export async function createMemoryDb(
  seed: DbSnapshot | null,
): Promise<MemoryDb> {
  const sqlite3 = await initializeSqliteWasm();
  const db = new sqlite3.oo1.DB(":memory:");
  try {
    runMigrations(db);
    const sync = db as unknown as { exec(arg: unknown): unknown };
    const sqlDb: SqlDb = { exec: async (arg) => sync.exec(arg) };
    return {
      db: await createSqlDbPort(sqlDb, seed),
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
