import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import type { DbSnapshot, OpenkkDbPort } from "@rubydogjp/openkk-engine";
import { createSqlDbPort } from "../sql/sql-db-port.js";
import { runMigrations } from "../sql/migrate.js";
import { type SqlDb } from "../sql/sql-db.js";

import { createMemoryDb } from "./memory-db.js";
import { runDbPortConformance } from "../../../engine/test-support/db-port-conformance.js";

runDbPortConformance("createMemoryDb (sync transport)", {
  makeAdapter: async () => (await createMemoryDb(null)).db,
  makeSeededAdapter: async (seed) => (await createMemoryDb(seed)).db,
  checksItsOwnSeeds: true,
});

async function createDeferredSqlTransportAdapter(
  seed: DbSnapshot | null,
): Promise<OpenkkDbPort> {
  const sqlite3 = await sqlite3InitModule();
  const db = new sqlite3.oo1.DB(":memory:");
  runMigrations(db);

  const sync = db as unknown as { exec(arg: unknown): unknown };
  const sqlDb: SqlDb = {
    exec: (arg) => Promise.resolve().then(() => sync.exec(arg)),
  };
  return createSqlDbPort(sqlDb, seed);
}

runDbPortConformance("sqlite core (deferred async transport)", {
  makeAdapter: () => createDeferredSqlTransportAdapter(null),
  makeSeededAdapter: (seed) => createDeferredSqlTransportAdapter(seed),
  checksItsOwnSeeds: true,
});
