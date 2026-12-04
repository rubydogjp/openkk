import { BookFileFormatError } from "./book-file-checks.js";
import { SCHEMA_MIGRATIONS, SCHEMA_VERSION } from "./schema.js";
import { transactionRollbackError } from "./transaction.js";

export type MigrationDb = {
  selectValue(sql: string): unknown;
  exec(...args: unknown[]): unknown;
};

export function runMigrations(db: MigrationDb): void {
  runMigrationsUpTo(db, SCHEMA_VERSION);
}

export function holdsAnOpenkkBook(
  db: Pick<MigrationDb, "selectValue">,
): boolean {
  return readSchemaVersion(db) > 0;
}

export function needsMigration(db: Pick<MigrationDb, "selectValue">): boolean {
  return readSchemaVersion(db) < SCHEMA_VERSION;
}

export function runMigrationsUpTo(
  db: MigrationDb,
  targetVersion: number,
): void {
  const currentVersion = readSchemaVersion(db);
  if (currentVersion > SCHEMA_VERSION) {
    throw new BookFileFormatError(
      "newer_schema",
      `schema_version ${currentVersion} is newer than app SCHEMA_VERSION ${SCHEMA_VERSION}; refusing to downgrade. Update the app.`,
    );
  }

  const pending = SCHEMA_MIGRATIONS.filter(
    (migration) =>
      migration.version > currentVersion && migration.version <= targetVersion,
  );
  if (pending.length === 0) {
    return;
  }
  const foreignKeysWereOn = Number(db.selectValue("PRAGMA foreign_keys")) === 1;
  db.exec("PRAGMA foreign_keys = OFF");
  try {
    applyMigrations(db, pending);
  } finally {
    if (foreignKeysWereOn) db.exec("PRAGMA foreign_keys = ON");
  }
}

function applyMigrations(
  db: MigrationDb,
  pending: ReadonlyArray<(typeof SCHEMA_MIGRATIONS)[number]>,
): void {
  for (const migration of pending) {
    db.exec("BEGIN");
    try {
      db.exec(migration.sql);
      db.exec({
        sql: `INSERT OR REPLACE INTO openkk_meta(key, value) VALUES('schema_version', ?)`,
        bind: [String(migration.version)],
      });
      db.exec("COMMIT");
    } catch (error) {
      let cause = error;
      try {
        db.exec("ROLLBACK");
      } catch (rollbackError) {
        cause = transactionRollbackError(error, rollbackError);
      }
      throw new Error(
        `migration to version ${migration.version} failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { cause },
      );
    }
  }
}

function readSchemaVersion(db: Pick<MigrationDb, "selectValue">): number {
  const tableExists = db.selectValue(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='openkk_meta'",
  );
  if (tableExists == null) {
    return 0;
  }
  const raw = db.selectValue(
    "SELECT value FROM openkk_meta WHERE key='schema_version'",
  );
  if (raw == null) {
    return 0;
  }
  const text = String(raw);
  if (!/^(0|[1-9]\d*)$/.test(text)) {
    throw new BookFileFormatError(
      "invalid_content",
      `invalid schema_version: ${JSON.stringify(text)}`,
    );
  }
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed)) {
    throw new BookFileFormatError(
      "invalid_content",
      `schema_version is outside the safe integer range: ${text}`,
    );
  }
  return parsed;
}
