import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import { closeTestBooks, tempBookPath } from "../../../test-support/books.js";
import { openMemoryBook } from "../memory-book.js";
import { splitLegacyBookFilePeriods } from "./legacy-book-split.js";

afterEach(closeTestBooks);

const BOOK_OF_26_1_12 = new URL(
  "../../../../../test/legacy-fixtures/v26.1.12/openkk.sqlite3",
  import.meta.url,
);
const PERIOD = "2026年分";
const BOOK_OWNER = "openkk-original-user";
const OPEN_THE_PERIOD = `UPDATE fiscal_periods SET data = json_set(data, '$.phase', 'journalizing', '$.documentsReceivedCompleted', json('false')) WHERE json_extract(data, '$.name') = '${PERIOD}'`;
const PERIOD_ID = `(SELECT id FROM fiscal_periods WHERE json_extract(data, '$.name') = '${PERIOD}')`;
const FIRST_ENTRY = `(SELECT id FROM entries WHERE fiscal_period_id = ${PERIOD_ID} AND local_id NOT LIKE 'virtual:%' ORDER BY date, id LIMIT 1)`;
const FIRST_ASSET = `(SELECT id FROM fixed_assets WHERE fiscal_period_id = ${PERIOD_ID} ORDER BY id LIMIT 1)`;

function bookOf26_1_12(...changes: string[]): Uint8Array {
  const filePath = tempBookPath();
  fs.copyFileSync(BOOK_OF_26_1_12, filePath);
  const database = new DatabaseSync(filePath);
  try {
    database.exec("PRAGMA ignore_check_constraints = ON");
    for (const sql of changes) database.exec(sql);
  } finally {
    database.close();
  }
  return new Uint8Array(fs.readFileSync(filePath));
}

async function splitOf(...changes: string[]) {
  const split = await splitLegacyBookFilePeriods(
    bookOf26_1_12(...changes),
    BOOK_OWNER,
  );
  const period =
    split.periods.find((candidate) => candidate.fiscalPeriod.name === PERIOD) ??
    null;
  return { split, period };
}

async function storedEntriesOf(bytes: Uint8Array, fiscalPeriodId: string) {
  const book = await openMemoryBook(bytes);
  try {
    return await book.db.entries.getAll(fiscalPeriodId);
  } finally {
    book.close();
  }
}

describe("moving a period of an earlier version that holds values the rules refuse", () => {
  it.each([
    [
      "an empty description",
      `UPDATE entries SET description = '' WHERE id = ${FIRST_ENTRY}`,
    ],
    [
      "a date outside the period",
      `UPDATE entries SET date = '2025-12-31' WHERE id = ${FIRST_ENTRY}`,
    ],
    [
      "nothing but 0 yen",
      `UPDATE entry_lines SET amount = 0 WHERE entry_id = ${FIRST_ENTRY}`,
    ],
    [
      "an amount below 1 yen",
      `UPDATE entry_lines SET amount = amount + 0.5 WHERE entry_id = ${FIRST_ENTRY}`,
    ],
  ])(
    "moves the period and sets aside the one entry with %s, as it was",
    async (_label, change) => {
      const before = await splitOf(OPEN_THE_PERIOD);
      const { split, period } = await splitOf(OPEN_THE_PERIOD, change);

      expect(split.unreadable).toEqual([]);
      expect(period?.setAside?.entries).toHaveLength(1);
      expect(period?.setAside?.fixedAssetCount).toBe(0);
      expect(period?.entries).toHaveLength(before.period!.entries.length - 1);
      expect(
        (await storedEntriesOf(period!.bytes, period!.fiscalPeriod.id)).map(
          (entry) => entry.id,
        ),
      ).toEqual(period!.entries.map((entry) => entry.id));
      const [setAside] = period!.setAside!.entries;
      const original = before.period!.entries.find(
        (entry) => entry.id === setAside!.id,
      );
      expect(original).toBeDefined();
      expect(setAside!.lines).toHaveLength(original!.lines.length);
    },
  );

  it("moves an entry with one line of 0 yen as it is, since the rules take such a line", async () => {
    const { period } = await splitOf(
      OPEN_THE_PERIOD,
      `INSERT INTO entry_lines(entry_id, id, side, book_account_id, amount, partner_name, tax_category_id, business_category_id, position) SELECT entry_id, 'zero-line', 'debit', book_account_id, 0, partner_name, tax_category_id, business_category_id, 99 FROM entry_lines WHERE entry_id = ${FIRST_ENTRY} LIMIT 1`,
    );

    expect(period?.setAside).toBeNull();
    expect(
      period?.entries.some((entry) =>
        entry.lines.some(
          (line) => line.id === "zero-line" && line.amount === 0,
        ),
      ),
    ).toBe(true);
  });

  it("moves a fixed asset whose acquisition cost has a part below 1 yen at the whole yen below it, and sets nothing aside", async () => {
    const before = await splitOf(OPEN_THE_PERIOD);
    const cost = before.period!.fixedAssets[0]!.acquisitionCost;
    const { period } = await splitOf(
      OPEN_THE_PERIOD,
      `UPDATE fixed_assets SET data = json_set(data, '$.acquisitionCost', ${cost} + 0.75) WHERE id = ${FIRST_ASSET}`,
    );

    expect(period?.setAside).toBeNull();
    expect(period?.fixedAssets.map((asset) => asset.acquisitionCost)).toEqual([
      cost,
    ]);
  });

  it("sets aside a fixed asset whose acquisition cost is 0 and counts it", async () => {
    const before = await splitOf(OPEN_THE_PERIOD);
    const { period } = await splitOf(
      OPEN_THE_PERIOD,
      `UPDATE fixed_assets SET data = json_set(data, '$.acquisitionCost', 0) WHERE id = ${FIRST_ASSET}`,
    );

    expect(period?.setAside).toEqual({ entries: [], fixedAssetCount: 1 });
    expect(period?.fixedAssets).toHaveLength(
      before.period!.fixedAssets.length - 1,
    );
    expect(period?.entries).toHaveLength(before.period!.entries.length);
  });

  it("sets aside and counts a fixed asset that breaks the rules for a reason other than its cost, and moves the rest of the period", async () => {
    const before = await splitOf(OPEN_THE_PERIOD);
    const { split, period } = await splitOf(
      OPEN_THE_PERIOD,
      `UPDATE fixed_assets SET data = json_set(data, '$.usefulLife', 200) WHERE id = ${FIRST_ASSET}`,
    );

    expect(split.unreadable).toEqual([]);
    expect(period?.setAside).toEqual({ entries: [], fixedAssetCount: 1 });
    expect(period?.fixedAssets).toHaveLength(
      before.period!.fixedAssets.length - 1,
    );
    expect(period?.entries).toHaveLength(before.period!.entries.length);
  });

  it("drops the entries made at closing from a period closed provisionally, as the move does, and does not count them as set aside", async () => {
    const { period } = await splitOf(
      `UPDATE fiscal_periods SET data = json_set(data, '$.phase', 'pre_closing', '$.documentsReceivedCompleted', json('false')) WHERE json_extract(data, '$.name') = '${PERIOD}'`,
      `UPDATE entry_lines SET amount = amount + 0.5 WHERE entry_id IN (SELECT id FROM entries WHERE fiscal_period_id = ${PERIOD_ID} AND local_id LIKE 'virtual:%')`,
    );

    expect(period?.setAside).toBeNull();
    expect(
      period?.entries.some((entry) => entry.localId?.startsWith("virtual:")),
    ).toBe(false);
  });

  it("does not move a closed period that holds such a value, since it could not take the entry back", async () => {
    const { split, period } = await splitOf(
      `UPDATE entries SET description = '' WHERE id = ${FIRST_ENTRY}`,
    );

    expect(period).toBeNull();
    expect(split.unreadable.map((unread) => unread.name)).toEqual([PERIOD]);
  });
});
