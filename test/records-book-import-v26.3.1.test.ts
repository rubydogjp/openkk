import fs from "node:fs";
import { describe, expect, it } from "vitest";

import { createOpenkkBackendApi } from "../packages/backend-api/src/index.js";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "../packages/embedded-backend-adapter/src/index.js";
import {
  createRecordsBookFiles,
  keepFiscalPeriodIdInBook,
  PORTABLE_BOOK_OWNER_USER_ID,
} from "../packages/driver/src/index.js";
import {
  bookFormat,
  createMemoryDb,
} from "../packages/db-shared/src/memory/index.js";

const DATABASE_OF_26_3_1 = new URL(
  "./legacy-fixtures/v26.3.1/openkk.sqlite3",
  import.meta.url,
);

describe("a database of 26.3.1 taken into a product without book files", () => {
  it("writes nothing when two periods in the file overlap each other, and leaves out the period whose data was purged", async () => {
    const backend = createOpenkkEmbeddedBackendAdapter(
      createOpenkkBackendApi((await createMemoryDb(null)).db, {
        userId: "cloud-user",
      }),
      reportUnexpectedFailureToConsole,
    );
    const bookFiles = createRecordsBookFiles({
      backend,
      bookFormat,
      platform: {
        files: { save: () => {}, saveBookFile: async () => "saved" },
      },
      bookOwnerUserId: PORTABLE_BOOK_OWNER_USER_ID,
      fiscalPeriodIdInBook: keepFiscalPeriodIdInBook,
      now: () => Date.parse("2026-12-31T12:00:00.000Z"),
    });

    const plan = await bookFiles.inspect(
      new Uint8Array(fs.readFileSync(DATABASE_OF_26_3_1)),
    );

    expect(
      plan.items.map((item) => [
        item.fiscalPeriodName,
        item.case,
        item.existingFiscalPeriodId,
        item.existingFiscalPeriodName,
      ]),
    ).toEqual([
      ["2023年分", "new", null, null],
      ["2024年分", "new", null, null],
      ["2023年分", "overlapping", null, "2023年分"],
      ["2025年分", "new", null, null],
      ["2027年分", "new", null, null],
    ]);
    await expect(plan.apply()).rejects.toThrow(
      "apply() was called on an import plan that reviewBookImport blocks",
    );
    expect(await backend.fiscalPeriods.getAll()).toEqual([]);
  });
});
