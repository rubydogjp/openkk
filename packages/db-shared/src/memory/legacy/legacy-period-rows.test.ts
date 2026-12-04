import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { SCHEMA_MIGRATIONS } from "../../sql/schema.js";

import type { FiscalPeriodDbRecord } from "@rubydogjp/openkk-engine";

import { bookBytesAsTheLastReleaseWroteThem } from "../../../test-support/books.js";
import { openMemoryBook, type MemoryBook } from "../index.js";
import {
  inspectLegacyDatabaseFile,
  LAST_SCHEMA_VERSION_OF_LEGACY_RELEASES,
  readLegacyPeriodRows,
} from "./legacy-period-rows.js";

const DATABASE_OF_THE_FIRST_RELEASE = path.resolve(
  import.meta.dirname,
  "../../../../../test/legacy-fixtures/v26.1.12/openkk.sqlite3",
);

const openAdapters: MemoryBook[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const adapter of openAdapters.splice(0)) adapter.close();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function open(bytes: Uint8Array | null): Promise<MemoryBook> {
  const adapter = await openMemoryBook(bytes);
  openAdapters.push(adapter);
  return adapter;
}

function tempFileWith(bytes: Uint8Array): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-legacy-rows-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "openkk.sqlite3");
  fs.writeFileSync(filePath, bytes);
  return filePath;
}

function fiscalPeriodIdsIn(bytes: Uint8Array): string[] {
  const database = new DatabaseSync(tempFileWith(bytes), { readOnly: true });
  try {
    return (
      database.prepare("SELECT id FROM fiscal_periods").all() as Array<{
        id: string;
      }>
    ).map((row) => row.id);
  } finally {
    database.close();
  }
}

function withIndexesOlderThanTheirTable(
  bytes: Uint8Array,
  tableName: string,
  changeOfTheTable: string,
): Uint8Array {
  const filePath = tempFileWith(bytes);
  const database = new DatabaseSync(filePath, {
    enableForeignKeyConstraints: false,
  });
  let indexPages: number[];
  let pageSize: number;
  try {
    indexPages = (
      database
        .prepare(
          "SELECT rootpage FROM sqlite_master WHERE type = 'index' AND tbl_name = ?",
        )
        .all(tableName) as Array<{ rootpage: number }>
    ).map((index) => index.rootpage);
    pageSize = (
      database.prepare("PRAGMA page_size").get() as { page_size: number }
    ).page_size;
    database.exec(changeOfTheTable);
  } finally {
    database.close();
  }
  const changed = new Uint8Array(fs.readFileSync(filePath));
  for (const page of indexPages) {
    const start = (page - 1) * pageSize;
    changed.set(bytes.subarray(start, start + pageSize), start);
  }
  return changed;
}

function migratedOnDiskAsTheLastReleaseWould(bytes: Uint8Array): Uint8Array {
  const filePath = tempFileWith(bytes);
  const database = new DatabaseSync(filePath, {
    enableForeignKeyConstraints: false,
  });
  try {
    const stored = Number(
      (
        database
          .prepare("SELECT value FROM openkk_meta WHERE key = 'schema_version'")
          .get() as { value: string }
      ).value,
    );
    for (const migration of SCHEMA_MIGRATIONS) {
      if (
        migration.version <= stored ||
        migration.version > LAST_SCHEMA_VERSION_OF_LEGACY_RELEASES
      ) {
        continue;
      }
      database.exec(migration.sql);
      database
        .prepare(
          "INSERT OR REPLACE INTO openkk_meta(key, value) VALUES('schema_version', ?)",
        )
        .run(String(migration.version));
    }
  } finally {
    database.close();
  }
  return new Uint8Array(fs.readFileSync(filePath));
}

function storedPeriod(id: string, year: number): FiscalPeriodDbRecord {
  return {
    id,
    userId: "user-1",
    name: `${year}年分`,
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    phase: "pre_opening",
    archiveStatus: "active",
    archivedAt: null,
    openingBalancesCompleted: false,
    documentsReceivedCompleted: false,
    masterSetId: "jp-2026",
    opening: { balanceLines: [], journals: [] },
    createdAt: `${year}-01-01T00:00:00.000Z`,
    updatedAt: `${year}-01-01T00:00:00.000Z`,
  };
}

describe("readLegacyPeriodRows", () => {
  it("reads each period's rows as the previous version stored them, at its last schema and not as this version migrates them", async () => {
    const withZeroReversal = storedPeriod("fp-zero-reversal", 2026);
    const other = storedPeriod("fp-other", 2027);
    const bytes = await bookBytesAsTheLastReleaseWroteThem(
      {
        fiscalPeriods: [withZeroReversal, other],
        entries: [],
        fixedAssets: [],
      },
      [
        `INSERT INTO opening_journals (fiscal_period_id, id, date, description, business_rate, position) VALUES ('${withZeroReversal.id}', 'zero-reversal', '2026-01-01', '0 円だけの再振替', 1, 0)`,
        `INSERT INTO opening_journal_lines (fiscal_period_id, opening_journal_id, id, side, book_account_id, amount, partner_name, tax_category_id, business_category_id, position) VALUES ('${withZeroReversal.id}', 'zero-reversal', 'line', 'debit', 'acct_cash', 0, '', 'tax_out_of_scope', 'biz_none', 0)`,
      ],
    );

    const rows = await readLegacyPeriodRows(bytes);
    const readByThisVersion = await open(bytes);

    expect([...rows.keys()].sort()).toEqual(
      [withZeroReversal.id, other.id].sort(),
    );
    expect(rows.get(withZeroReversal.id)).toContain("zero-reversal");
    expect(rows.get(other.id)).not.toContain("zero-reversal");
    expect(
      (await readByThisVersion.db.fiscalPeriods.getById(withZeroReversal.id))
        ?.opening.journals,
    ).toEqual([]);
    expect(await readLegacyPeriodRows(bytes)).toEqual(rows);
  });

  it("reads every period of a database the first release wrote at its older schema, the same as after the last release migrated the file", async () => {
    const bytes = new Uint8Array(
      fs.readFileSync(DATABASE_OF_THE_FIRST_RELEASE),
    );

    const rows = await readLegacyPeriodRows(bytes);

    expect([...rows.keys()].sort()).toEqual(fiscalPeriodIdsIn(bytes).sort());
    for (const [fiscalPeriodId, periodRows] of rows) {
      expect(periodRows).toContain(fiscalPeriodId);
    }
    expect(
      await readLegacyPeriodRows(migratedOnDiskAsTheLastReleaseWould(bytes)),
    ).toEqual(rows);
  });
});

describe("inspectLegacyDatabaseFile", () => {
  const EMPTY = { fiscalPeriods: [], entries: [], fixedAssets: [] };

  it("counts the periods of the database of a legacy release, and tells it from a book of this version and from other files", async () => {
    const book = await open(null);
    const firstRelease = new Uint8Array(
      fs.readFileSync(DATABASE_OF_THE_FIRST_RELEASE),
    );

    expect(await inspectLegacyDatabaseFile(firstRelease)).toEqual({
      fiscalPeriodCount: fiscalPeriodIdsIn(firstRelease).length,
    });
    expect(fiscalPeriodIdsIn(firstRelease).length).toBeGreaterThan(0);
    expect(
      await inspectLegacyDatabaseFile(
        await bookBytesAsTheLastReleaseWroteThem(EMPTY, []),
      ),
    ).toEqual({ fiscalPeriodCount: 0 });
    expect(await inspectLegacyDatabaseFile(book.exportBytes())).toBeNull();
    expect(
      await inspectLegacyDatabaseFile(
        new TextEncoder().encode("not a database"),
      ),
    ).toBeNull();
    expect(
      await inspectLegacyDatabaseFile(
        await bookBytesAsTheLastReleaseWroteThem(EMPTY, [
          "UPDATE openkk_meta SET value = 'u' WHERE key = 'schema_version'",
        ]),
      ),
    ).toBeNull();
  });

  it("reads the version and counts the periods in the tables, whatever indexes older than their tables say", async () => {
    const firstRelease = new Uint8Array(
      fs.readFileSync(DATABASE_OF_THE_FIRST_RELEASE),
    );
    const periodCount = fiscalPeriodIdsIn(firstRelease).length;

    expect(
      await inspectLegacyDatabaseFile(
        withIndexesOlderThanTheirTable(
          firstRelease,
          "openkk_meta",
          "UPDATE openkk_meta SET rowid = rowid + 100 WHERE key = 'schema_version'",
        ),
      ),
    ).toEqual({ fiscalPeriodCount: periodCount });
    expect(
      await inspectLegacyDatabaseFile(
        withIndexesOlderThanTheirTable(
          firstRelease,
          "fiscal_periods",
          "DELETE FROM fiscal_periods WHERE id = (SELECT min(id) FROM fiscal_periods)",
        ),
      ),
    ).toEqual({ fiscalPeriodCount: periodCount - 1 });
  });

  it("does not take a database without the table of the version for a legacy release", async () => {
    expect(
      await inspectLegacyDatabaseFile(
        await bookBytesAsTheLastReleaseWroteThem(EMPTY, [
          "DROP TABLE openkk_meta",
        ]),
      ),
    ).toBeNull();
  });

  it("still tells the database of a legacy release when its periods cannot be counted", async () => {
    expect(
      await inspectLegacyDatabaseFile(
        await bookBytesAsTheLastReleaseWroteThem(EMPTY, [
          "DROP TABLE fiscal_periods",
        ]),
      ),
    ).toEqual({ fiscalPeriodCount: null });
  });
});
