import { describe, expect, it } from "vitest";

import {
  runMigrations,
  runMigrationsUpTo,
  type MigrationDb,
} from "./migrate.js";
import { SCHEMA_MIGRATIONS, SCHEMA_VERSION } from "./schema.js";

describe("SQLite schema", () => {
  it("keeps migration versions unique, ordered, and contiguous", () => {
    const versions = SCHEMA_MIGRATIONS.map(({ version }) => version);
    expect(versions).toEqual(versions.map((_, index) => index + 1));
  });
});

type FakeMeta = {
  schemaVersion: number | string | null;
  metaTableExists: boolean;
  foreignKeys: boolean;
};

function createFakeDb(initial: Partial<FakeMeta> = {}): {
  db: MigrationDb;
  state: FakeMeta;
  execLog: Array<string | { sql: string; bind?: unknown[] }>;
  setExecError: (error: Error | null) => void;
  setRollbackError: (error: Error | null) => void;
} {
  const state: FakeMeta = {
    metaTableExists: initial.metaTableExists ?? false,
    schemaVersion: initial.schemaVersion ?? null,
    foreignKeys: initial.foreignKeys ?? false,
  };
  const execLog: Array<string | { sql: string; bind?: unknown[] }> = [];
  let pendingError: Error | null = null;
  let rollbackError: Error | null = null;

  const db: MigrationDb = {
    selectValue(sql) {
      if (sql.includes("FROM sqlite_master") && sql.includes("openkk_meta")) {
        return state.metaTableExists ? 1 : null;
      }
      if (sql.includes("FROM openkk_meta") && sql.includes("schema_version")) {
        return state.schemaVersion == null ? null : String(state.schemaVersion);
      }
      if (sql === "PRAGMA foreign_keys") return state.foreignKeys ? 1 : 0;
      throw new Error(`unexpected selectValue: ${sql}`);
    },
    exec(arg: string | { sql: string; bind?: unknown[] }) {
      execLog.push(arg);
      const sql = typeof arg === "string" ? arg : arg.sql;
      if (sql.startsWith("PRAGMA foreign_keys = ")) {
        state.foreignKeys = sql.endsWith("ON");
        return;
      }
      if (sql === "ROLLBACK" && rollbackError != null) {
        throw rollbackError;
      }
      if (pendingError != null && sql !== "BEGIN" && sql !== "ROLLBACK") {
        throw pendingError;
      }

      if (
        typeof arg === "object" &&
        arg.sql.includes("INSERT OR REPLACE INTO openkk_meta")
      ) {
        const version = Number.parseInt(String(arg.bind?.[0] ?? "0"), 10);
        state.schemaVersion = version;
        state.metaTableExists = true;
      }
    },
  };

  return {
    db,
    state,
    execLog,
    setExecError(error) {
      pendingError = error;
    },
    setRollbackError(error) {
      rollbackError = error;
    },
  };
}

describe("runMigrations", () => {
  it("applies all migrations on a fresh DB (version 0 → SCHEMA_VERSION)", () => {
    const { db, state, execLog } = createFakeDb({ metaTableExists: false });
    runMigrations(db);
    expect(state.schemaVersion).toBe(SCHEMA_VERSION);

    const beginCount = execLog.filter((sql) => sql === "BEGIN").length;
    const commitCount = execLog.filter((sql) => sql === "COMMIT").length;
    expect(beginCount).toBe(SCHEMA_VERSION);
    expect(commitCount).toBe(SCHEMA_VERSION);
  });

  it("migrates with foreign keys off and puts the previous mode back, even when a migration fails", () => {
    const enabled = createFakeDb({ metaTableExists: false, foreignKeys: true });
    runMigrations(enabled.db);
    expect(enabled.execLog[0]).toBe("PRAGMA foreign_keys = OFF");
    expect(enabled.execLog.at(-1)).toBe("PRAGMA foreign_keys = ON");
    expect(enabled.state.foreignKeys).toBe(true);

    const failing = createFakeDb({ metaTableExists: false, foreignKeys: true });
    failing.setExecError(new Error("boom"));
    expect(() => runMigrations(failing.db)).toThrow(/migration to version 1/);
    expect(failing.state.foreignKeys).toBe(true);

    const disabled = createFakeDb({ metaTableExists: false });
    runMigrations(disabled.db);
    expect(disabled.state.foreignKeys).toBe(false);
  });

  it("is a no-op when current version already matches", () => {
    const { db, execLog } = createFakeDb({
      metaTableExists: true,
      schemaVersion: SCHEMA_VERSION,
    });
    runMigrations(db);
    expect(execLog).toEqual([]);
  });

  it("stops at the version asked for, and leaves a database already past it as it is", () => {
    const fresh = createFakeDb({ metaTableExists: false });
    runMigrationsUpTo(fresh.db, 2);
    expect(fresh.state.schemaVersion).toBe(2);
    expect(fresh.execLog.filter((sql) => sql === "COMMIT")).toHaveLength(2);

    const past = createFakeDb({
      metaTableExists: true,
      schemaVersion: SCHEMA_VERSION,
    });
    runMigrationsUpTo(past.db, 2);
    expect(past.state.schemaVersion).toBe(SCHEMA_VERSION);
    expect(past.execLog).toEqual([]);
  });

  it("throws when DB version is newer than app (refuses downgrade)", () => {
    const { db, execLog } = createFakeDb({
      metaTableExists: true,
      schemaVersion: SCHEMA_VERSION + 1,
    });
    expect(() => runMigrations(db)).toThrow(/newer than app SCHEMA_VERSION/);
    expect(execLog).toEqual([]);
  });

  it("rolls back and surfaces error when migration SQL fails", () => {
    const { db, setExecError, execLog, state } = createFakeDb({
      metaTableExists: false,
    });
    setExecError(new Error("syntax error near 'WHATEVER'"));
    expect(() => runMigrations(db)).toThrow(/migration to version 1 failed/);

    expect(execLog[0]).toBe("PRAGMA foreign_keys = OFF");
    expect(execLog[1]).toBe("BEGIN");
    expect(execLog).toContain("ROLLBACK");
    expect(state.schemaVersion).toBeNull();
  });

  it("retains the migration failure when rollback also fails", () => {
    const { db, setExecError, setRollbackError } = createFakeDb({
      metaTableExists: false,
    });
    const migrationError = new Error("migration write failed");
    const rollbackError = new Error("rollback failed");
    setExecError(migrationError);
    setRollbackError(rollbackError);

    let thrown: unknown;
    try {
      runMigrations(db);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(Error);
    const combined = (thrown as Error).cause;
    expect(combined).toBeInstanceOf(AggregateError);
    expect((combined as AggregateError).cause).toBe(migrationError);
    expect((combined as AggregateError).errors).toEqual([
      migrationError,
      rollbackError,
    ]);
  });

  it("keeps the migration failure as the cause when SQLite has already rolled the migration back", () => {
    const { db, setExecError, setRollbackError } = createFakeDb({
      metaTableExists: false,
    });
    const migrationError = new Error("database or disk is full");
    setExecError(migrationError);
    setRollbackError(new Error("cannot rollback - no transaction is active"));

    let thrown: unknown;
    try {
      runMigrations(db);
    } catch (error) {
      thrown = error;
    }

    expect((thrown as Error).cause).toBe(migrationError);
  });

  it("reads schema_version=0 when meta table exists but row is missing", () => {
    const { db, state } = createFakeDb({
      metaTableExists: true,
      schemaVersion: null,
    });
    runMigrations(db);
    expect(state.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("rejects a malformed schema version instead of treating it as a fresh DB", () => {
    const { db, execLog } = createFakeDb({
      metaTableExists: true,
      schemaVersion: "1broken",
    });
    expect(() => runMigrations(db)).toThrow(/invalid schema_version/);
    expect(execLog).toEqual([]);
  });
});
