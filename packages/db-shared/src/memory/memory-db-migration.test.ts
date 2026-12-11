import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { createSqlDbPort } from "../sql/sql-db-port.js";
import { runMigrations, runMigrationsUpTo } from "../sql/migrate.js";
import { SCHEMA_MIGRATIONS, SCHEMA_VERSION } from "../sql/schema.js";
import { type SqlDb } from "../sql/sql-db.js";
import type { DbSnapshot } from "@rubydogjp/openkk-engine";
import { describe, expect, it } from "vitest";

import { LEGACY_OPENING_CAPITAL_CASES } from "../../../engine/test-support/legacy/legacy-opening-capital-cases.js";

async function createVersion1Db() {
  const sqlite3 = await sqlite3InitModule();
  const db = new sqlite3.oo1.DB(":memory:");
  db.exec(SCHEMA_MIGRATIONS[0]!.sql);
  db.exec({
    sql: `INSERT INTO openkk_meta(key, value) VALUES('schema_version', '1')`,
  });
  return db;
}

describe("SQLite migration from v1", () => {
  it.each([
    ["OFF", 0],
    ["ON", 1],
  ] as const)(
    "adds constraints and preserves valid records with foreign keys %s before migrating",
    async (foreignKeys, foreignKeysPragma) => {
      const db = await createVersion1Db();
      db.exec(`PRAGMA foreign_keys = ${foreignKeys}`);
      const period = {
        id: "fp-1",
        name: "FY2026",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        stage: "journalizing",
        archived: false,
        settingsCompleted: true,
        openingBalancesCompleted: true,
        documentsReceivedCompleted: false,
        opening: {
          id: "opening-1",
          userId: "user-1",
          fiscalPeriodId: "fp-1",
          openingBalanceLines: [
            { id: "balance-1", accountId: "a:現金", amount: 1000 },
            { id: "balance-2", accountId: "l:元入金", amount: 1000 },
          ],
          carryoverJournals: [
            {
              id: "journal-1",
              date: "2026-01-01",
              description: "carryover",
              businessRate: 1,
              lines: [
                {
                  id: "journal-line-1",
                  side: "debit",
                  bookAccountId: "acct_cash",
                  amount: 1000,
                  partnerName: "",
                  taxCategoryName: "対象外",
                  businessCategoryName: "対象外",
                },
                {
                  id: "journal-line-2",
                  side: "credit",
                  bookAccountId: "acct_sales",
                  amount: 1000,
                  partnerName: "",
                  taxCategoryName: "custom-tax",
                  businessCategoryName: "custom-business",
                },
              ],
            },
          ],
        },
      };
      const entry = {
        id: "entry-1",
        fiscalPeriodId: "fp-1",
        date: "2026-04-01",
        description: "opening",
        localId: "source-1",
        businessRate: 1,
        lines: [
          {
            side: "debit",
            bookAccountId: "acct_cash",
            amount: 1000,
            partnerName: "",
            taxCategoryName: "対象外",
            businessCategoryName: "対象外",
          },
          {
            side: "credit",
            bookAccountId: "acct_sales",
            amount: 1000,
            partnerName: "",
            taxCategoryName: "custom-tax",
            businessCategoryName: "custom-business",
          },
        ],
      };
      const entryWithoutLocalId = {
        ...entry,
        id: "entry-without-local-id",
        localId: "",
      };
      const fixedAsset = {
        id: "asset-1",
        fiscalPeriodId: period.id,
        name: "PC",
        acquisitionDate: "2026-01-01",
        acquisitionCost: 100_000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        businessRate: 1,
        status: "active",
        disposalDate: "",
        disposalPrice: 0,
        bookAccountId: "acct_equipment",
      };
      const purgedPeriod = {
        id: "fp-purged",
        name: "FY2025",
        startDate: "2025-01-01",
        endDate: "2025-12-31",
        stage: "post_closing",
        archived: true,
        archiveDataAvailable: false,
        settingsCompleted: true,
        openingBalancesCompleted: true,
        documentsReceivedCompleted: true,
      };
      const startedPeriod = {
        id: "fp-started",
        name: "FY2027",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
        archived: false,
        settingsCompleted: true,
        openingBalancesCompleted: false,
        documentsReceivedCompleted: false,
      };
      for (const item of [period, purgedPeriod, startedPeriod]) {
        db.exec({
          sql: `INSERT INTO fiscal_periods VALUES(?, ?, ?, 1, 1)`,
          bind: [item.id, "user-1", JSON.stringify(item)],
        });
      }
      db.exec({
        sql: `INSERT INTO entries VALUES(?, ?, ?, ?, 1, 1)`,
        bind: [entry.id, period.id, entry.date, JSON.stringify(entry)],
      });
      db.exec({
        sql: `INSERT INTO entries VALUES(?, ?, ?, ?, 1, 1)`,
        bind: [
          entryWithoutLocalId.id,
          period.id,
          entryWithoutLocalId.date,
          JSON.stringify(entryWithoutLocalId),
        ],
      });
      db.exec({
        sql: `INSERT INTO fixed_assets VALUES(?, ?, ?, 1, 1)`,
        bind: [fixedAsset.id, period.id, JSON.stringify(fixedAsset)],
      });
      db.exec({
        sql: `INSERT INTO closings VALUES(?, ?, ?)`,
        bind: [period.id, 2026, 1],
      });
      expect(db.selectValue("PRAGMA foreign_keys")).toBe(foreignKeysPragma);

      runMigrations(db);

      expect(db.selectValue("PRAGMA foreign_keys")).toBe(foreignKeysPragma);
      expect(
        db.selectValue(
          `SELECT value FROM openkk_meta WHERE key='schema_version'`,
        ),
      ).toBe(String(SCHEMA_VERSION));
      expect(
        db.selectValue(`SELECT local_id FROM entries WHERE id='entry-1'`),
      ).toBe("source-1");
      expect(
        db.selectValue(
          `SELECT local_id FROM entries WHERE id='entry-without-local-id'`,
        ),
      ).toBeNull();
      expect(db.selectValue(`SELECT COUNT(*) FROM entry_lines`)).toBe(4);
      expect(
        db.selectValue(
          `SELECT json_type(data, '$.opening') FROM fiscal_periods WHERE id='fp-1'`,
        ),
      ).toBeNull();
      expect(
        db.selectValue(
          `SELECT json_extract(data, '$.phase') FROM fiscal_periods WHERE id='fp-1'`,
        ),
      ).toBe("pre_closing");
      expect(
        db.selectValue(
          `SELECT json_extract(data, '$.archiveStatus') FROM fiscal_periods WHERE id='fp-1'`,
        ),
      ).toBe("active");
      expect(
        db.selectValue(
          `SELECT json_extract(data, '$.archiveStatus') FROM fiscal_periods WHERE id='fp-purged'`,
        ),
      ).toBe("purged");
      expect(
        db.selectValue(
          `SELECT json_extract(data, '$.phase') FROM fiscal_periods WHERE id='fp-started'`,
        ),
      ).toBe("journalizing");
      expect(
        db.selectValue(
          `SELECT COUNT(*) FROM fiscal_periods
          WHERE json_type(data, '$.archiveDataAvailable') IS NOT NULL
             OR json_type(data, '$.settingsCompleted') IS NOT NULL`,
        ),
      ).toBe(0);
      expect(
        db.selectValue(
          `SELECT COUNT(*) FROM sqlite_master
          WHERE type='table' AND name IN ('pre_closings', 'closings')`,
        ),
      ).toBe(0);
      expect(
        db.selectValue(
          `SELECT account_id FROM opening_balance_lines WHERE fiscal_period_id='fp-1'`,
        ),
      ).toBe("a:現金");
      expect(
        db.selectValue(
          `SELECT id FROM opening_journals WHERE fiscal_period_id='fp-1'`,
        ),
      ).toBe("journal-1");
      expect(
        db.selectValue(
          `SELECT id FROM opening_journal_lines WHERE fiscal_period_id='fp-1'`,
        ),
      ).toBe("journal-line-1");
      expect(
        db.selectValue(
          `SELECT COUNT(*) FROM entry_lines WHERE entry_id='entry-1'`,
        ),
      ).toBe(2);
      expect(
        db.selectValue(
          `SELECT json_type(data, '$.disposalDate') FROM fixed_assets WHERE id='asset-1'`,
        ),
      ).toBe("null");
      expect(
        db.selectValue(
          `SELECT json_type(data, '$.archivedAt') FROM fiscal_periods WHERE id='fp-1'`,
        ),
      ).toBe("null");
      expect(
        db.selectValue(
          `SELECT json_type(data, '$.disposalPrice') FROM fixed_assets WHERE id='asset-1'`,
        ),
      ).toBe("null");
      expect(
        db.selectValue(
          `SELECT tax_category_id FROM entry_lines WHERE entry_id='entry-1' AND position=0`,
        ),
      ).toBe("tax_out_of_scope");
      expect(
        db.selectValue(
          `SELECT tax_category_id FROM opening_journal_lines WHERE fiscal_period_id='fp-1' AND position=0`,
        ),
      ).toBe("tax_out_of_scope");
      expect(
        db.selectValue(
          `SELECT tax_category_id FROM entry_lines WHERE entry_id='entry-1' AND position=1`,
        ),
      ).toBe("custom-tax");
      expect(
        db.selectValue(
          `SELECT business_category_id FROM opening_journal_lines WHERE fiscal_period_id='fp-1' AND position=1`,
        ),
      ).toBe("custom-business");
      const sync = db as unknown as { exec(arg: unknown): unknown };
      const sqlDb: SqlDb = { exec: async (arg) => sync.exec(arg) };
      const adapter = await createSqlDbPort(sqlDb, null);
      await expect(
        adapter.fiscalPeriods.getById("fp-1"),
      ).resolves.toMatchObject({
        id: "fp-1",
        phase: "pre_closing",
        openingBalancesCompleted: true,
        documentsReceivedCompleted: false,
      });
      const migratedEntries = await adapter.entries.getAll("fp-1");
      expect(migratedEntries).toHaveLength(2);
      expect(
        migratedEntries.find((item) => item.id === "entry-without-local-id")
          ?.localId,
      ).toBeNull();
      expect(() =>
        db.exec({
          sql: `INSERT INTO entries VALUES(?, ?, ?, ?, ?, ?, 1, 1)`,
          bind: ["entry-invalid", "fp-1", "2026-02-30", "", "invalid", 1],
        }),
      ).toThrow(/CHECK constraint failed/);
      db.exec(`DELETE FROM fiscal_periods WHERE id='fp-1'`);
      expect(db.selectValue(`SELECT COUNT(*) FROM entries`)).toBe(0);
      expect(db.selectValue(`SELECT COUNT(*) FROM opening_balance_lines`)).toBe(
        0,
      );
      expect(db.selectValue(`SELECT COUNT(*) FROM opening_journals`)).toBe(0);
      expect(db.selectValue(`SELECT COUNT(*) FROM opening_journal_lines`)).toBe(
        0,
      );
      expect(db.selectValue(`SELECT COUNT(*) FROM entry_lines`)).toBe(0);
    },
  );

  it("clears disposal fields that the fixed asset status does not use", async () => {
    const db = await createVersion1Db();
    db.exec({
      sql: `INSERT INTO fiscal_periods VALUES(?, ?, ?, 1, 1)`,
      bind: [
        "fp-1",
        "user-1",
        JSON.stringify({
          id: "fp-1",
          name: "FY2026",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          stage: "journalizing",
          archived: false,
          settingsCompleted: true,
          openingBalancesCompleted: true,
          documentsReceivedCompleted: false,
        }),
      ],
    });
    const assets = [
      { id: "asset-sold", status: "sold", disposalPrice: 5000 },
      { id: "asset-disposed", status: "disposed", disposalPrice: 5000 },
      { id: "asset-retired", status: "retired", disposalPrice: 0 },
      { id: "asset-active", status: "active", disposalPrice: 5000 },
    ];
    for (const asset of assets) {
      db.exec({
        sql: `INSERT INTO fixed_assets VALUES(?, ?, ?, 1, 1)`,
        bind: [
          asset.id,
          "fp-1",
          JSON.stringify({
            ...asset,
            disposalDate: "2026-06-30",
            fiscalPeriodId: "fp-1",
            name: "PC",
            acquisitionDate: "2026-01-01",
            acquisitionCost: 100_000,
            acquisitionPaidFrom: null,
            usefulLife: 4,
            depreciationMethod: "straight_line",
            businessRate: 1,
            bookAccountId: "acct_equipment",
          }),
        ],
      });
    }

    runMigrations(db);

    const disposal = (id: string) =>
      db.selectArray(
        `SELECT json_extract(data, '$.disposalDate'), json_extract(data, '$.disposalPrice')
          FROM fixed_assets WHERE id = ?`,
        [id],
      );
    expect(disposal("asset-sold")).toEqual(["2026-06-30", 5000]);
    expect(disposal("asset-disposed")).toEqual(["2026-06-30", null]);
    expect(disposal("asset-retired")).toEqual([null, null]);
    expect(disposal("asset-active")).toEqual([null, null]);
  });

  it("rolls back instead of accepting malformed stored JSON", async () => {
    const db = await createVersion1Db();
    db.exec({
      sql: `INSERT INTO fiscal_periods VALUES('fp-1', 'user-1', '{invalid', 1, 1)`,
    });

    expect(() => runMigrations(db)).toThrow(/migration to version 2 failed/);
    expect(
      db.selectValue(
        `SELECT value FROM openkk_meta WHERE key='schema_version'`,
      ),
    ).toBe("1");
    expect(db.selectValue(`SELECT COUNT(*) FROM fiscal_periods`)).toBe(1);
  });

  it("rolls back instead of silently deleting orphan records", async () => {
    const db = await createVersion1Db();
    db.exec({
      sql: `INSERT INTO entries VALUES(?, ?, ?, ?, 1, 1)`,
      bind: [
        "entry-orphan",
        "missing-period",
        "2026-04-01",
        JSON.stringify({
          id: "entry-orphan",
          fiscalPeriodId: "missing-period",
          date: "2026-04-01",
          description: "orphan",
          localId: "",
          businessRate: 1,
          lines: [],
        }),
      ],
    });

    expect(() => runMigrations(db)).toThrow(/migration to version 2 failed/);
    expect(
      db.selectValue(
        `SELECT value FROM openkk_meta WHERE key='schema_version'`,
      ),
    ).toBe("1");
    expect(db.selectValue(`SELECT COUNT(*) FROM entries`)).toBe(1);
  });
});

describe("SQLite migration to v6", () => {
  it("leaves a period whose stored row breaks the rules of its table as it is, so that only that period cannot be read, and brings the others to the shape of version 6", async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(":memory:");
    runMigrationsUpTo(db, 5);
    const insertPeriod = (id: string, phase: string) =>
      db.exec({
        sql: `INSERT INTO fiscal_periods(id, user_id, data, created_at, updated_at) VALUES(?, 'user-1', ?, 0, 0)`,
        bind: [
          id,
          JSON.stringify({
            id,
            name: id,
            startDate: "2025-01-01",
            endDate: "2025-12-31",
            phase,
            archiveStatus: "active",
            archivedAt: null,
            openingBalancesCompleted: true,
            documentsReceivedCompleted: false,
          }),
        ],
      });
    insertPeriod("fp-readable", "journalizing");
    db.exec("PRAGMA ignore_check_constraints = ON");
    insertPeriod("fp-broken", "unknown_phase");
    db.exec("PRAGMA ignore_check_constraints = OFF");

    runMigrations(db);

    const masterSetOf = (id: string) =>
      db.selectValue(
        `SELECT json_extract(data, '$.masterSetId') FROM fiscal_periods WHERE id = '${id}'`,
      );
    expect(masterSetOf("fp-readable")).toBe("jp-2026");
    expect(masterSetOf("fp-broken")).toBeNull();
    expect(
      db.selectValue(
        `SELECT value FROM openkk_meta WHERE key = 'schema_version'`,
      ),
    ).toBe(String(SCHEMA_VERSION));
  });

  it("indexes the entries and fixed assets of a period in the order the app reads them, so reading them sorts nothing, also in a book whose version 5 indexes end with the id", async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(":memory:");
    runMigrationsUpTo(db, 5);

    runMigrations(db);

    const reads: Array<{ sql: string; bind: unknown }> = [];
    const port = await createSqlDbPort(
      {
        exec: async (arg) => {
          const { sql, bind } = arg as { sql: string; bind: unknown };
          if (/^\s*SELECT\b/i.test(sql)) reads.push({ sql, bind });
          return db.exec(arg as never);
        },
      },
      null,
    );
    reads.length = 0;
    await port.entries.getAll("fp-1");
    await port.fixedAssets.getAll("fp-1");
    const plans = reads.map(({ sql, bind }) =>
      (
        db.exec({
          sql: `EXPLAIN QUERY PLAN ${sql}`,
          bind: bind as never,
          returnValue: "resultRows",
          rowMode: "array",
        }) as unknown as Array<[number, number, number, string]>
      )
        .map((row) => row[3])
        .join(" | "),
    );

    expect(
      db.selectValues(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('entries', 'fixed_assets') AND sql IS NOT NULL ORDER BY name`,
      ),
    ).toEqual([
      "idx_entries_fp_date_created",
      "idx_entries_fp_local_id",
      "idx_fixed_assets_fp_created",
    ]);
    expect(plans.join("\n")).toContain("idx_entries_fp_date_created");
    expect(plans.join("\n")).toContain("idx_fixed_assets_fp_created");
    expect(plans.filter((plan) => plan.includes("TEMP B-TREE"))).toEqual([]);
  });

  it("removes the opening reversals that move no amount, which the screens of 26.1 saved as drafts, and keeps the others", async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(":memory:");
    runMigrationsUpTo(db, 5);
    const line = (
      id: string,
      side: "debit" | "credit",
      bookAccountId: string,
      amount: number,
    ) => ({
      id,
      side,
      bookAccountId,
      amount,
      partnerName: "",
      taxCategoryId: "tax_out_of_scope",
      businessCategoryId: "biz_none",
    });
    await createSqlDbPort({ exec: async (arg) => db.exec(arg as never) }, {
      fiscalPeriods: [
        {
          id: "fp-1",
          userId: "user-1",
          name: "2026年分",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          phase: "journalizing",
          archiveStatus: "active",
          archivedAt: null,
          openingBalancesCompleted: false,
          documentsReceivedCompleted: false,
          masterSetId: "jp-2026",
          opening: {
            balanceLines: [],
            journals: [
              {
                id: "journal-draft",
                date: "2026-01-01",
                description: "期首再振替",
                businessRate: 1,
                lines: [
                  line("draft-d", "debit", "acct_receivable", 0),
                  line("draft-c", "credit", "acct_sales", 0),
                ],
              },
              {
                id: "journal-reversal",
                date: "2026-01-01",
                description: "再振替: 未払費用",
                businessRate: 1,
                lines: [
                  line("reversal-d", "debit", "acct_liability_未払費用", 3_300),
                  line("reversal-c", "credit", "acct_communication", 3_300),
                ],
              },
            ],
          },
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      entries: [],
      fixedAssets: [],
    } satisfies DbSnapshot);
    db.exec(
      `INSERT INTO opening_journals(fiscal_period_id, id, date, description, business_rate, position)
       VALUES('fp-1', 'journal-without-lines', '2026-01-01', '', 1, 2)`,
    );
    db.exec(`DELETE FROM openkk_meta WHERE key = 'last_changed_at'`);

    runMigrations(db);

    expect(
      db.selectValues(`SELECT id FROM opening_journals ORDER BY position`),
    ).toEqual(["journal-reversal"]);
    expect(
      db.selectValues(
        `SELECT id FROM opening_journal_lines ORDER BY opening_journal_id, position`,
      ),
    ).toEqual(["reversal-d", "reversal-c"]);
    expect(
      db.selectValue(
        `SELECT value FROM openkk_meta WHERE key='schema_version'`,
      ),
    ).toBe(String(SCHEMA_VERSION));
  });

  it("puts the business rates that an earlier version stored finer than one millionth on that unit, for entries, opening reversals and fixed assets, and leaves the others as stored", async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(":memory:");
    runMigrationsUpTo(db, 5);
    const line = (id: string, side: "debit" | "credit", amount: number) => ({
      id,
      side,
      bookAccountId: side === "debit" ? "acct_communication" : "acct_cash",
      amount,
      partnerName: "",
      taxCategoryId: "tax_out_of_scope",
      businessCategoryId: "biz_none",
    });
    const stamp = "2026-01-01T00:00:00.000Z";
    const entry = (id: string, businessRate: number) => ({
      id,
      userId: "user-1",
      fiscalPeriodId: "fp-1",
      date: "2026-03-01",
      description: "通信費",
      localId: null,
      businessRate,
      lines: [
        line(`${id}-d`, "debit", 3_000),
        line(`${id}-c`, "credit", 3_000),
      ],
      createdAt: stamp,
      updatedAt: stamp,
    });
    await createSqlDbPort({ exec: async (arg) => db.exec(arg as never) }, {
      fiscalPeriods: [
        {
          id: "fp-1",
          userId: "user-1",
          name: "2026年分",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          phase: "journalizing",
          archiveStatus: "active",
          archivedAt: null,
          openingBalancesCompleted: false,
          documentsReceivedCompleted: false,
          masterSetId: "jp-2026",
          opening: {
            balanceLines: [],
            journals: [
              {
                id: "journal-reversal",
                date: "2026-01-01",
                description: "再振替: 未払費用",
                businessRate: 2 / 3,
                lines: [
                  line("reversal-d", "debit", 3_300),
                  line("reversal-c", "credit", 3_300),
                ],
              },
            ],
          },
          createdAt: stamp,
          updatedAt: stamp,
        },
      ],
      entries: [entry("entry-half", 0.5), entry("entry-third", 1 / 3)],
      fixedAssets: [
        {
          id: "fa-1",
          userId: "user-1",
          fiscalPeriodId: "fp-1",
          name: "カメラ",
          acquisitionDate: "2026-02-01",
          acquisitionCost: 120_000,
          acquisitionPaidFrom: null,
          usefulLife: 4,
          depreciationMethod: "straight_line",
          depreciationRate: 0.25,
          openingBookValue: null,
          businessRate: 1 / 7,
          status: "active",
          disposalDate: null,
          disposalPrice: null,
          disposalProceedsTo: null,
          bookAccountId: "acct_equipment",
          createdAt: stamp,
          updatedAt: stamp,
        },
      ],
    } satisfies DbSnapshot);
    db.exec(`DELETE FROM openkk_meta WHERE key = 'last_changed_at'`);

    runMigrations(db);

    expect(
      db.selectValues(`SELECT business_rate FROM entries ORDER BY id`),
    ).toEqual([0.5, 0.333333]);
    expect(db.selectValue(`SELECT business_rate FROM opening_journals`)).toBe(
      0.666667,
    );
    expect(
      JSON.parse(String(db.selectValue(`SELECT data FROM fixed_assets`)))
        .businessRate,
    ).toBe(0.142857);
  });

  it("brings the rows that 26.3.1 wrote to the shape of version 6: archived periods become active, and a missing version and proceeds are filled", async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(":memory:");
    runMigrationsUpTo(db, 5);
    db.exec(
      `INSERT INTO fiscal_periods(id, user_id, data, created_at, updated_at)
       VALUES('fp-archived', 'user-1',
         '{"id":"fp-archived","name":"2025年分","startDate":"2025-01-01","endDate":"2025-12-31","phase":"post_closing","archiveStatus":"archived","archivedAt":"2026-03-01T00:00:00.000Z","openingBalancesCompleted":true,"documentsReceivedCompleted":true}',
         0, 0),
       ('fp-purged', 'user-1',
         '{"id":"fp-purged","name":"2024年分","startDate":"2024-01-01","endDate":"2024-12-31","phase":"post_closing","archiveStatus":"purged","archivedAt":"2025-03-01T00:00:00.000Z","openingBalancesCompleted":true,"documentsReceivedCompleted":true,"masterSetId":"jp-2099"}',
         0, 0)`,
    );
    db.exec(
      `INSERT INTO fixed_assets(id, fiscal_period_id, data, created_at, updated_at)
       VALUES('fa-1', 'fp-archived',
         '{"id":"fa-1","fiscalPeriodId":"fp-archived","name":"カメラ","acquisitionDate":"2025-02-01","acquisitionCost":120000,"usefulLife":4,"depreciationMethod":"straight_line","businessRate":1,"status":"active","disposalDate":null,"disposalPrice":null,"bookAccountId":"acct_equipment"}',
         0, 0)`,
    );
    db.exec(`DELETE FROM openkk_meta WHERE key = 'last_changed_at'`);

    runMigrations(db);

    const periodData = (id: string) =>
      JSON.parse(
        String(
          db.selectValue(`SELECT data FROM fiscal_periods WHERE id = '${id}'`),
        ),
      );
    expect(periodData("fp-archived")).toMatchObject({
      archiveStatus: "active",
      archivedAt: null,
      masterSetId: "jp-2026",
    });
    expect(periodData("fp-purged")).toMatchObject({
      archiveStatus: "purged",
      archivedAt: "2025-03-01T00:00:00.000Z",
      masterSetId: "jp-2099",
    });
    expect(
      JSON.parse(
        String(
          db.selectValue(`SELECT data FROM fixed_assets WHERE id = 'fa-1'`),
        ),
      ),
    ).toMatchObject({ disposalProceedsTo: null });
  });

  it("sets the capital of a completed opening that does not balance to assets minus liabilities, as the carryovers of 26.1 left it out or wrong, and leaves every other opening as stored", async () => {
    const sqlite3 = await sqlite3InitModule();
    const db = new sqlite3.oo1.DB(":memory:");
    runMigrationsUpTo(db, 5);
    const periodIdOf = (index: number) => `fp-${index}`;
    await createSqlDbPort({ exec: async (arg) => db.exec(arg as never) }, {
      fiscalPeriods: LEGACY_OPENING_CAPITAL_CASES.map((_, index) => ({
        id: periodIdOf(index),
        userId: "user-1",
        name: `${2026 + index}年分`,
        startDate: `${2026 + index}-01-01`,
        endDate: `${2026 + index}-12-31`,
        phase: "journalizing",
        archiveStatus: "active",
        archivedAt: null,
        openingBalancesCompleted: false,
        documentsReceivedCompleted: false,
        masterSetId: "jp-2026",
        opening: { balanceLines: [], journals: [] },
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      })),
      entries: [],
      fixedAssets: [],
    } satisfies DbSnapshot);
    LEGACY_OPENING_CAPITAL_CASES.forEach(({ completed, stored }, index) => {
      stored.forEach(([accountId, amount], position) => {
        db.exec({
          sql: `INSERT INTO opening_balance_lines(fiscal_period_id, id, account_id, amount, position) VALUES(?, ?, ?, ?, ?)`,
          bind: [periodIdOf(index), accountId, accountId, amount, position],
        });
      });
      if (completed) {
        db.exec({
          sql: `UPDATE fiscal_periods SET data = json_set(data, '$.openingBalancesCompleted', json('true')) WHERE id = ?`,
          bind: [periodIdOf(index)],
        });
      }
    });

    runMigrations(db);

    const linesOf = (periodId: string) =>
      db
        .selectArrays(
          `SELECT account_id, amount FROM opening_balance_lines WHERE fiscal_period_id = ? ORDER BY position`,
          [periodId],
        )
        .map(([accountId, amount]) => [accountId, Number(amount)]);
    expect(
      LEGACY_OPENING_CAPITAL_CASES.map(({ opening }, index) => [
        opening,
        linesOf(periodIdOf(index)),
      ]),
    ).toEqual(
      LEGACY_OPENING_CAPITAL_CASES.map(({ opening, read }) => [opening, read]),
    );
  });
});
