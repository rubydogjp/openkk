import {
  assertNoNulCharacter,
  refusingNulCharacters,
  serializePortOperations,
  type DbSnapshot,
  type OpenkkDbPort,
} from "@rubydogjp/openkk-engine";
import { createClosingsDb, createPreClosingsDb } from "./closing-store.js";
import { createEntriesDb } from "./entry-store.js";
import { createFiscalPeriodsDb } from "./fiscal-period-store.js";
import { createFixedAssetsDb } from "./fixed-asset-store.js";
import { seedStores } from "./seed-store.js";
import type { SqlDb } from "./sql-db.js";

export async function createSqlDbPort(
  db: SqlDb,
  seed: DbSnapshot | null,
): Promise<OpenkkDbPort> {
  await db.exec("PRAGMA foreign_keys = ON");
  if (seed != null) {
    assertNoNulCharacter(seed, "seed");
    await seedStores(db, seed);
  }
  return serializePortOperations<OpenkkDbPort>({
    fiscalPeriods: refusingNulCharacters(
      "fiscalPeriods",
      createFiscalPeriodsDb(db),
    ),
    entries: refusingNulCharacters("entries", createEntriesDb(db)),
    fixedAssets: refusingNulCharacters("fixedAssets", createFixedAssetsDb(db)),
    preClosings: refusingNulCharacters("preClosings", createPreClosingsDb(db)),
    closings: refusingNulCharacters("closings", createClosingsDb(db)),
  });
}
