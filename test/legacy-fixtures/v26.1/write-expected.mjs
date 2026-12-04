import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const OWNER_USER_ID = "openkk-original-user";
const ARCHIVE_ZIPS = ["archive-2025-closed.zip", "archive-2026-carried.zip"];

const [releaseDir, fixtureDir] = process.argv.slice(2);
if (releaseDir == null || fixtureDir == null) {
  throw new Error(
    "usage: node write-expected.mjs <folder with v26.1 checked out, npm ci and npm run build:packages done> <folder with the book and zips the browser wrote>",
  );
}

const RELEASE_VERSION = JSON.parse(
  readFileSync(
    resolve(releaseDir, "packages/embedded-backend/package.json"),
    "utf8",
  ),
).version;

const fromRelease = (path) =>
  import(pathToFileURL(resolve(releaseDir, path)).href);

const { default: sqlite3InitModule } = await fromRelease(
  "node_modules/@sqlite.org/sqlite-wasm/node.mjs",
);
const { createSqlDbPort, runMigrations } = await fromRelease(
  "packages/server-ports/dist/index.js",
);
const { createOpenkkEmbeddedBackend } = await fromRelease(
  "packages/embedded-backend/dist/index.js",
);
const { createOpenkkEmbeddedBackendAdapter } = await fromRelease(
  "packages/embedded-backend-adapter/dist/index.js",
);
const { readFiscalPeriodArchiveZip } = await fromRelease(
  "packages/client-domain/dist/index.js",
);

const sqlite3 = await sqlite3InitModule({
  print: () => {},
  printErr: (message) => console.error("[sqlite-wasm]", message),
});

async function openReleaseDatabase(bytes) {
  const database = new sqlite3.oo1.DB(":memory:");
  if (bytes != null) {
    const pointer = sqlite3.wasm.allocFromTypedArray(bytes);
    const resultCode = sqlite3.capi.sqlite3_deserialize(
      database.pointer,
      "main",
      pointer,
      bytes.byteLength,
      bytes.byteLength,
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE |
        sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE,
    );
    if (resultCode !== sqlite3.capi.SQLITE_OK) {
      throw new Error(`sqlite3_deserialize failed: ${resultCode}`);
    }
  }
  runMigrations(database);
  const db = await createSqlDbPort(
    { exec: async (arg) => database.exec(arg) },
    null,
  );
  return { database, db };
}

async function readReleaseRecords(database, db) {
  const records = [];
  for (const fiscalPeriod of await db.fiscalPeriods.getAllByUser(
    OWNER_USER_ID,
  )) {
    records.push({
      fiscalPeriod,
      entries: await db.entries.getAll(fiscalPeriod.id),
      fixedAssets: await db.fixedAssets.getAllByFiscalPeriod(fiscalPeriod.id),
      entryIdsInStoredOrder: database.selectValues(
        "SELECT id FROM entries WHERE fiscal_period_id = ? ORDER BY rowid",
        [fiscalPeriod.id],
      ),
      fixedAssetIdsInStoredOrder: database.selectValues(
        "SELECT id FROM fixed_assets WHERE fiscal_period_id = ? ORDER BY rowid",
        [fiscalPeriod.id],
      ),
    });
  }
  return records;
}

const book = await openReleaseDatabase(
  new Uint8Array(readFileSync(join(fixtureDir, "openkk.sqlite3"))),
);
const databaseRecords = await readReleaseRecords(book.database, book.db);
const schemaVersion = book.database.selectValue(
  "SELECT value FROM openkk_meta WHERE key = 'schema_version'",
);
book.database.close();

async function importedByRelease(zip) {
  const target = await openReleaseDatabase(null);
  const backend = createOpenkkEmbeddedBackendAdapter(
    createOpenkkEmbeddedBackend(target.db, { userId: OWNER_USER_ID }),
  );
  await backend.fiscalPeriod.importArchived(readFiscalPeriodArchiveZip(zip));
  const [record] = await readReleaseRecords(target.database, target.db);
  target.database.close();
  return record;
}

const zipRecords = {};
for (const name of ARCHIVE_ZIPS) {
  zipRecords[name] = await importedByRelease(
    new Uint8Array(readFileSync(join(fixtureDir, name))),
  );
}

writeFileSync(
  join(fixtureDir, "expected.json"),
  `${JSON.stringify(
    {
      madeBy: `v${RELEASE_VERSION}`,
      userId: OWNER_USER_ID,
      schemaVersion,
      database: databaseRecords,
      zips: zipRecords,
    },
    null,
    2,
  )}\n`,
);
console.log(
  `wrote ${fixtureDir}/expected.json: schema ${schemaVersion}, ${databaseRecords.length} periods, ${ARCHIVE_ZIPS.length} zips`,
);
