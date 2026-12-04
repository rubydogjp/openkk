import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { createOpenkkBackendApi } from "../packages/backend-api/src/index.js";
import { createMemoryDb } from "../packages/db-shared/src/memory/index.js";
import {
  importEntryRecords,
  loadJournalMaster,
  planJournalImport,
} from "../packages/driver/src/index.js";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "../packages/embedded-backend-adapter/src/index.js";
import { JOURNAL_EXPORT_RECORDS } from "./legacy-fixtures/journal-exports.mjs";

const FIXTURES = path.join(import.meta.dirname, "legacy-fixtures");
const RELEASES = ["v26.1.12", "v26.2.11", "v26.3.1"] as const;
const PERCENTS_PER_ONE = 100;

function businessRateThatReleaseWrote(
  release: (typeof RELEASES)[number],
  rate: number,
): number {
  return release === "v26.1.12"
    ? Math.round(rate * PERCENTS_PER_ONE) / PERCENTS_PER_ONE
    : rate;
}
const KINDS = ["csv", "json"] as const;

function amountOf(value: string): number {
  return Number(value.replaceAll(",", ""));
}

describe.each(RELEASES)("journal files that %s wrote", (release) => {
  it.each(KINDS)(
    "adds every entry of a %s export with its dates, texts, shares, numbers, lines, partners and categories",
    async (kind) => {
      const backend = createOpenkkEmbeddedBackendAdapter(
        createOpenkkBackendApi((await createMemoryDb(null)).db, {
          userId: "user-1",
        }),
        reportUnexpectedFailureToConsole,
      );
      const created = await backend.fiscalPeriods.create({
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      });
      const period = await backend.fiscalPeriods.start(created.id);
      const master = await loadJournalMaster(backend, period.masterSetId);

      const plan = planJournalImport({
        fileKind: kind,
        bytes: new Uint8Array(
          fs.readFileSync(
            path.join(FIXTURES, release, `journal-export.${kind}`),
          ),
        ),
        fiscalPeriod: period,
        currentEntries: [],
        master,
      });

      expect(plan.kind).toBe("append");
      if (plan.kind !== "append") return;
      expect(plan.fromLegacyCsv).toBe(kind === "csv");
      await importEntryRecords(backend, period.id, plan.entries, master);
      const stored = await backend.entries.getAll(period.id);
      expect(
        stored.map((entry) => ({
          date: entry.date,
          description: entry.description,
          businessRate: entry.businessRate,
          localId: entry.localId,
          lines: entry.lines.map((line) => ({
            side: line.side,
            bookAccountId: line.bookAccountId,
            amount: line.amount,
            partnerName: line.partnerName ?? "",
            taxCategoryId: line.taxCategoryId,
            businessCategoryId: line.businessCategoryId,
          })),
        })),
      ).toEqual(
        JOURNAL_EXPORT_RECORDS.map((record) => ({
          date: record.date,
          description: record.description,
          businessRate: businessRateThatReleaseWrote(
            release,
            record.businessRate,
          ),
          localId: record.localId ?? record.id,
          lines: record.lines.map((line) => ({
            side: line.side,
            bookAccountId: line.bookAccountId,
            amount: amountOf(line.amount),
            partnerName: line.partnerName,
            taxCategoryId: line.taxCategoryId,
            businessCategoryId: line.businessCategoryId,
          })),
        })),
      );
    },
  );
});
