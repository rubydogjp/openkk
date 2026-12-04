import { expect, it } from "vitest";
import {
  archiveClosingRecords,
  buildFiscalPeriodArchivePayload,
  readLegacyArchiveZip,
} from "../packages/driver/src/domain/index.js";

import { createLegacyArchiveZip } from "../packages/driver/test-support/legacy/legacy-archive-zip.js";
import { createMemoryDb } from "../packages/db-shared/src/memory/index.js";
import { createOpenkkBackendApi } from "../packages/backend-api/src/index.js";

it("restores an archive zip of an earlier version that holds more entries than one import batch", async () => {
  const source = createOpenkkBackendApi((await createMemoryDb(null)).db, {
    userId: "user-1",
  });
  const period = await source.fiscalPeriods.create({
    name: "2026年分",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  await source.fiscalPeriods.start(period.id);
  await source.fiscalPeriods.patch(period.id, {
    openingBalancesCompleted: true,
  });
  for (const batch of [0, 1]) {
    await source.entries.importMany(
      period.id,
      Array.from({ length: 5_001 }, (_, index) => ({
        date: "2026-06-01",
        description: "売上",
        localId: `${batch}-${index}`,
        businessRate: 1,
        lines: (["debit", "credit"] as const).map((side) => ({
          side,
          bookAccountId: side === "debit" ? "acct_cash" : "acct_sales",
          amount: 100,
          partnerName: "",
          taxCategoryId: "tax_out_of_scope",
          businessCategoryId: "biz_none",
        })),
      })),
    );
  }
  await source.preClosings.run(period.id);
  await source.closings.run(period.id, []);
  const closed = await source.fiscalPeriods.patch(period.id, {
    documentsReceivedCompleted: true,
  });
  const entries = await source.entries.getAll(period.id);
  const zip = createLegacyArchiveZip(
    buildFiscalPeriodArchivePayload({
      createdAt: "2027-01-01T00:00:00Z",
      fiscalPeriod: closed,
      entries,
      fixedAssets: [],
      closings: archiveClosingRecords(closed),
    }),
  );
  const target = createOpenkkBackendApi((await createMemoryDb(null)).db, {
    userId: "user-1",
  });
  const restored = await target.fiscalPeriods.importArchived(
    readLegacyArchiveZip(zip),
  );
  const restoredEntries = await target.entries.getAll(restored.id);
  const content = (items: typeof entries) =>
    items
      .map(({ date, description, businessRate, localId, lines }) => ({
        date,
        description,
        businessRate,
        localId,
        lines: lines.map(
          ({
            side,
            bookAccountId,
            amount,
            partnerName,
            taxCategoryId,
            businessCategoryId,
          }) => ({
            side,
            bookAccountId,
            amount,
            partnerName,
            taxCategoryId,
            businessCategoryId,
          }),
        ),
      }))
      .sort((left, right) => left.localId!.localeCompare(right.localId!));
  expect(restoredEntries).toHaveLength(10_002);
  expect(content(restoredEntries)).toEqual(content(entries));
}, 30_000);
