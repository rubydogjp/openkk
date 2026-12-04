import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { createOpenkkBackendApi } from "../packages/backend-api/src/index.js";
import {
  isMaterializedVirtualEntry,
  readLegacyArchiveZip,
  storedEntryToRecord,
  type EntryRecord,
} from "../packages/driver/src/domain/index.js";
import {
  formatJournalExport,
  hasJournalTableChanges,
  planJournalImport,
} from "../packages/driver/src/usecases/entries/journal-file.js";
import {
  journalMasterOfSet,
  loadMasterSets,
} from "../packages/driver/src/usecases/records/load-records.js";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "../packages/embedded-backend-adapter/src/index.js";
import { createMemoryDb } from "../packages/db-shared/src/memory/index.js";

const FIXTURE_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "legacy-fixtures/v26.3.1",
);
const RELEASE_ZIPS = fs
  .readdirSync(FIXTURE_DIR)
  .filter((name) => name.endsWith(".zip"));

async function periodWrittenByTheRelease(zipName: string) {
  const backend = createOpenkkEmbeddedBackendAdapter(
    createOpenkkBackendApi((await createMemoryDb(null)).db, {
      userId: "round-trip-user",
    }),
    reportUnexpectedFailureToConsole,
  );
  const period = await backend.fiscalPeriods.importArchived(
    readLegacyArchiveZip(
      new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, zipName))),
    ),
  );
  const master = journalMasterOfSet(
    await loadMasterSets(backend),
    period.masterSetId ?? "",
  );
  const records = (await backend.entries.getAll(period.id)).map((entry) =>
    storedEntryToRecord(entry, period.id, master),
  );
  return {
    period,
    master,
    records,
    enteredByHand: records.filter(
      (record) => !isMaterializedVirtualEntry(record),
    ),
  };
}

const linesOf = (records: ReadonlyArray<EntryRecord>) =>
  records.map((record) => ({
    date: record.date,
    description: record.description,
    businessRate: record.businessRate,
    lines: record.lines.map((line) => [
      line.side,
      line.bookAccountId,
      line.amount,
      line.partnerName ?? "",
      line.taxCategoryId,
      line.businessCategoryId,
    ]),
  }));

describe("journal files of a year the release wrote", () => {
  it("has years with entries to take round", async () => {
    const counts = await Promise.all(
      RELEASE_ZIPS.map(
        async (name) =>
          (await periodWrittenByTheRelease(name)).enteredByHand.length,
      ),
    );

    expect([...RELEASE_ZIPS].sort()).toEqual([
      "archive-2023-closed.zip",
      "archive-2024-closed.zip",
      "archive-2025-journalizing.zip",
    ]);
    expect(counts.every((count) => count > 0)).toBe(true);
  });

  it.each(RELEASE_ZIPS)(
    "%s: its own CSV is taken back as no change",
    async (name) => {
      const { period, master, records, enteredByHand } =
        await periodWrittenByTheRelease(name);
      const csv = formatJournalExport("csv", records, master);

      const plan = planJournalImport({
        fileKind: "csv",
        bytes: new TextEncoder().encode(csv),
        fiscalPeriod: period,
        currentEntries: records,
        master,
      });

      expect(plan.kind).toBe("replace");
      if (plan.kind !== "replace") return;
      expect(hasJournalTableChanges(plan.changes)).toBe(false);
      expect(plan.changes.unchangedCount).toBe(enteredByHand.length);
    },
  );

  it.each(RELEASE_ZIPS)(
    "%s: its own JSON gives back the same entries",
    async (name) => {
      const { period, master, records, enteredByHand } =
        await periodWrittenByTheRelease(name);
      const json = formatJournalExport("json", records, master);

      const plan = planJournalImport({
        fileKind: "json",
        bytes: new TextEncoder().encode(json),
        fiscalPeriod: period,
        currentEntries: [],
        master,
      });

      expect(plan.kind).toBe("append");
      if (plan.kind !== "append") return;
      expect(linesOf(plan.entries)).toEqual(linesOf(enteredByHand));
    },
  );
});
