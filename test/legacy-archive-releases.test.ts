import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readLegacyArchiveZip } from "../packages/driver/src/domain/index.js";

import { createLegacyArchiveZip } from "../packages/driver/test-support/legacy/legacy-archive-zip.js";
import { createMemoryDb } from "../packages/db-shared/src/memory/index.js";
import { createOpenkkBackendApi } from "../packages/backend-api/src/index.js";
import { buildExpectedClosingEntries } from "../packages/engine/src/index.js";

const RELEASES = ["v26.2.11", "v26.3.1"] as const;

const FIXTURES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "legacy-fixtures",
);

type DepreciationTerms = {
  depreciationRate: number;
  openingBookValue: number | null;
};

const TERMS_THE_RELEASE_LEFT_OUT: Record<
  string,
  Record<string, DepreciationTerms>
> = {
  "archive-2023-closed.zip": {
    ノートパソコン: { depreciationRate: 0.25, openingBookValue: null },
    カメラ: { depreciationRate: 0.2, openingBookValue: null },
    デスク: { depreciationRate: 0.125, openingBookValue: null },
  },
  "archive-2024-closed.zip": {
    ノートパソコン: { depreciationRate: 0.25, openingBookValue: 185_000 },
  },
  "archive-2025-journalizing.zip": {
    ノートパソコン: { depreciationRate: 0.25, openingBookValue: 125_000 },
  },
};

type ImportedRecords = {
  fiscalPeriod: Record<string, unknown>;
  entries: Array<Record<string, unknown>>;
  fixedAssets: Array<Record<string, unknown>>;
};

type ReleaseFixture = {
  userId: string;
  zips: Record<string, ImportedRecords>;
};

const GENERATED_ID =
  /\b[a-z]+_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;
const IMPORT_TIME_FIELDS = new Set(["createdAt", "updatedAt"]);

function withNumberedIds(records: ImportedRecords): unknown {
  const numbers = new Map<string, string>();
  const numbered = (id: string) => {
    if (!numbers.has(id)) numbers.set(id, `#${numbers.size + 1}`);
    return numbers.get(id)!;
  };
  const walk = (value: unknown): unknown => {
    if (typeof value === "string") return value.replace(GENERATED_ID, numbered);
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          IMPORT_TIME_FIELDS.has(key) ? "(import time)" : walk(item),
        ]),
      );
    }
    return value;
  };
  return walk(records);
}

function entryKey(entry: Record<string, unknown>): string {
  return JSON.stringify([entry.date, entry.description, entry.localId]);
}

function fixedAssetKey(asset: Record<string, unknown>): string {
  return JSON.stringify([asset.name, asset.acquisitionDate]);
}

function sortedLike<Item extends Record<string, unknown>>(
  items: ReadonlyArray<Item>,
  zipItems: ReadonlyArray<Record<string, unknown>>,
  keyOf: (item: Record<string, unknown>) => string,
): Item[] {
  const order = zipItems.map(keyOf);
  expect(new Set(order).size).toBe(order.length);
  return [...items].sort(
    (left, right) => order.indexOf(keyOf(left)) - order.indexOf(keyOf(right)),
  );
}

function inZipOrder(
  records: ImportedRecords,
  zip: {
    entries: ReadonlyArray<Record<string, unknown>>;
    fixedAssets: ReadonlyArray<Record<string, unknown>>;
  },
): ImportedRecords {
  return {
    ...records,
    entries: sortedLike(records.entries, zip.entries, entryKey),
    fixedAssets: sortedLike(
      records.fixedAssets,
      zip.fixedAssets,
      fixedAssetKey,
    ),
  };
}

describe.each(RELEASES)("%s", (release) => {
  const FIXTURE_DIR = path.join(FIXTURES_DIR, release);
  const fixture = JSON.parse(
    fs.readFileSync(path.join(FIXTURE_DIR, "expected.json"), "utf8"),
  ) as ReleaseFixture;

  describe("the fixtures", () => {
    it("record what the release imported from every zip it wrote", () => {
      expect(Object.keys(fixture.zips).sort()).toEqual(
        fs
          .readdirSync(FIXTURE_DIR)
          .filter((name) => name.endsWith(".zip"))
          .sort(),
      );
    });
  });

  describe("archive zips written by the release", () => {
    it.each(Object.keys(fixture.zips))(
      "%s is imported with the same records the release imported, read as the first version of accounts and categories",
      async (name) => {
        const db = (await createMemoryDb(null)).db;
        const backend = createOpenkkBackendApi(db, { userId: fixture.userId });
        const zip = new Uint8Array(
          fs.readFileSync(path.join(FIXTURE_DIR, name)),
        );

        const payload = readLegacyArchiveZip(zip);
        const imported = await backend.fiscalPeriods.importArchived(payload);
        const current: ImportedRecords = {
          fiscalPeriod: (await db.fiscalPeriods.getById(imported.id))!,
          entries: await db.entries.getAll(imported.id),
          fixedAssets: await db.fixedAssets.getAll(imported.id),
        };

        const released = inZipOrder(fixture.zips[name]!, payload);
        expect(withNumberedIds(current)).toEqual(
          withNumberedIds({
            ...released,
            fiscalPeriod: { ...released.fiscalPeriod, masterSetId: "jp-2026" },
            fixedAssets: released.fixedAssets.map((asset) => ({
              ...asset,
              acquisitionPaidFrom: null,
              disposalProceedsTo: null,
              ...TERMS_THE_RELEASE_LEFT_OUT[name]?.[String(asset.name)],
            })),
          }),
        );
      },
    );
  });

  describe("the archive zip format of the release", () => {
    it.each(Object.keys(fixture.zips))(
      "%s comes out byte for byte the same when it is read and written again, so the zips the tests make are the release's format",
      (name) => {
        const zip = new Uint8Array(
          fs.readFileSync(path.join(FIXTURE_DIR, name)),
        );

        expect(createLegacyArchiveZip(readLegacyArchiveZip(zip))).toEqual(zip);
      },
    );
  });

  describe("a sale recorded by the release", () => {
    it("is read without a destination and, when recalculated, books the proceeds on 普通預金 and the loss on 事業主貸", async () => {
      const db = (await createMemoryDb(null)).db;
      const backend = createOpenkkBackendApi(db, { userId: fixture.userId });
      const zip = new Uint8Array(
        fs.readFileSync(path.join(FIXTURE_DIR, "archive-2023-closed.zip")),
      );
      const imported = await backend.fiscalPeriods.importArchived(
        readLegacyArchiveZip(zip),
      );
      const assets = await db.fixedAssets.getAll(imported.id);
      const sold = assets.find((asset) => asset.status === "sold")!;
      expect(sold.disposalProceedsTo).toBeNull();

      const saleEntries = buildExpectedClosingEntries({
        periodStartDate: imported.startDate,
        periodEndDate: imported.endDate,
        entries: [],
        fixedAssets: [sold],
        openingJournals: [],
        bookAccounts: [],
      }).filter((entry) => entry.localId?.includes("fixed-asset-sale"));
      expect(
        saleEntries.map((entry) =>
          entry.lines.map((line) => [line.side, line.bookAccountId]),
        ),
      ).toEqual([
        [
          ["debit", "acct_bank"],
          ["credit", sold.bookAccountId],
        ],
        [
          ["debit", "acct_proprietor_withdrawal"],
          ["credit", sold.bookAccountId],
        ],
      ]);
    });
  });
});

describe("v26.1.12, which wrote the first archive format and carried openings without their capital", () => {
  const FIXTURE_DIR = path.join(FIXTURES_DIR, "v26.1.12");
  const fixture = JSON.parse(
    fs.readFileSync(path.join(FIXTURE_DIR, "expected.json"), "utf8"),
  ) as ReleaseFixture;

  async function importZip(name: string) {
    const db = (await createMemoryDb(null)).db;
    const backend = createOpenkkBackendApi(db, { userId: fixture.userId });
    const payload = readLegacyArchiveZip(
      new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, name))),
    );
    const imported = await backend.fiscalPeriods.importArchived(payload);
    return {
      payload,
      fiscalPeriod: (await db.fiscalPeriods.getById(imported.id))!,
      entries: await db.entries.getAll(imported.id),
      fixedAssets: await db.fixedAssets.getAll(imported.id),
    };
  }

  it("records what the release imported from every zip it wrote", () => {
    expect(Object.keys(fixture.zips).sort()).toEqual(
      fs
        .readdirSync(FIXTURE_DIR)
        .filter((name) => name.endsWith(".zip"))
        .sort(),
    );
  });

  it.each(Object.keys(fixture.zips))(
    "%s is imported with the entries the release imported from it",
    async (name) => {
      const imported = await importZip(name);
      const released = inZipOrder(fixture.zips[name]!, imported.payload);

      expect(
        withNumberedIds({
          fiscalPeriod: {},
          entries: sortedLike(
            imported.entries,
            imported.payload.entries,
            entryKey,
          ),
          fixedAssets: [],
        }),
      ).toEqual(
        withNumberedIds({
          fiscalPeriod: {},
          entries: released.entries,
          fixedAssets: [],
        }),
      );
    },
  );

  it.each(Object.keys(fixture.zips))(
    "%s keeps the period and every fixed asset field the release imported, reading the empty disposal values of the first format as null",
    async (name) => {
      const imported = await importZip(name);
      const released = fixture.zips[name]!;
      const PERIOD_FIELDS = [
        "name",
        "startDate",
        "endDate",
        "phase",
        "openingBalancesCompleted",
        "documentsReceivedCompleted",
      ];
      const ASSET_FIELDS = [
        "name",
        "acquisitionDate",
        "acquisitionCost",
        "usefulLife",
        "depreciationMethod",
        "businessRate",
        "status",
        "disposalDate",
        "disposalPrice",
        "bookAccountId",
      ];
      const pick = (record: Record<string, unknown>, fields: string[]) =>
        Object.fromEntries(fields.map((field) => [field, record[field]]));
      const FIRST_FORMAT_EMPTY_DISPOSAL = new Map<string, unknown>([
        ["disposalDate", ""],
        ["disposalPrice", 0],
      ]);
      const readAsTheFirstFormatIsRead = (asset: Record<string, unknown>) =>
        Object.fromEntries(
          Object.entries(pick(asset, ASSET_FIELDS)).map(([field, value]) => [
            field,
            FIRST_FORMAT_EMPTY_DISPOSAL.get(field) === value ? null : value,
          ]),
        );
      const byKey = (assets: Record<string, unknown>[]) =>
        [...assets].sort((left, right) =>
          fixedAssetKey(left).localeCompare(fixedAssetKey(right)),
        );

      expect(pick(imported.fiscalPeriod, PERIOD_FIELDS)).toEqual(
        pick(released.fiscalPeriod, PERIOD_FIELDS),
      );
      expect(
        byKey(imported.fixedAssets).map((asset) => pick(asset, ASSET_FIELDS)),
      ).toEqual(
        byKey(released.fixedAssets as Record<string, unknown>[]).map(
          readAsTheFirstFormatIsRead,
        ),
      );
    },
  );

  it("sets the capital of the carried opening to assets minus liabilities, and reads the category names of its reversals as ids", async () => {
    const { fiscalPeriod } = await importZip("archive-2026-carried.zip");

    expect({
      balances: fiscalPeriod.opening.balanceLines.map((line) => [
        line.accountId,
        line.amount,
      ]),
      reversals: fiscalPeriod.opening.journals.map((journal) => [
        journal.description,
        journal.lines.map((line) => [
          line.taxCategoryId,
          line.businessCategoryId,
        ]),
      ]),
    }).toEqual({
      balances: [
        ["a:その他の預金", 426_000],
        ["l:未払金", 70_000],
        ["l:元入金", 356_000],
      ],
      reversals: [
        [
          "再振替: 年末の外注費 (未払)",
          [
            ["tax_10", "biz_none"],
            ["tax_10", "biz_none"],
          ],
        ],
        [
          "前払いの家賃の再振替",
          [
            ["", ""],
            ["", ""],
          ],
        ],
      ],
    });
  });

  it("fills in the rate and the opening book value of the fixed assets by the legal straight-line method", async () => {
    const termsOf = async (name: string) =>
      (await importZip(name)).fixedAssets
        .map((asset) => [
          asset.name,
          asset.status,
          asset.depreciationRate,
          asset.openingBookValue,
        ])
        .sort();

    expect({
      closed: await termsOf("archive-2025-closed.zip"),
      carried: await termsOf("archive-2026-carried.zip"),
    }).toEqual({
      closed: [
        ["カメラ", "sold", 0.2, null],
        ["デスク", "disposed", 0.125, null],
        ["ノートパソコン", "active", 0.25, null],
      ],
      carried: [["ノートパソコン", "active", 0.25, 185_000]],
    });
  });

  it.each(Object.keys(fixture.zips))(
    "%s comes out byte for byte the same when it is read and written again",
    (name) => {
      const zip = new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, name)));

      expect(createLegacyArchiveZip(readLegacyArchiveZip(zip))).toEqual(zip);
    },
  );
});
