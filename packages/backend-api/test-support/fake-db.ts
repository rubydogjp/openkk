import {
  masterSetForStartDate,
  VIRTUAL_ENTRY_LOCAL_ID_PREFIX,
  type EntryDbRecord,
  type EntryDbUpsertInput,
  type FiscalPeriodDbRecord,
  type FixedAssetDbRecord,
  type OpenkkDbPort,
} from "@rubydogjp/openkk-engine";

import { TEST_TIMESTAMP } from "./api-records.js";

export type StoredRecords = {
  fiscalPeriods: FiscalPeriodDbRecord[];
  entries: EntryDbRecord[];
  fixedAssets: FixedAssetDbRecord[];
};

export type FakeDb = OpenkkDbPort & { writes: string[] };

function namedFields<Fields extends object>(fields: Fields): Partial<Fields> {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<Fields>;
}

function unsupported(name: string): () => Promise<never> {
  return async () => {
    throw new Error(`${name} is not supported by the test db`);
  };
}

export function createFakeDb(stored: StoredRecords): FakeDb {
  const fiscalPeriods = new Map(
    stored.fiscalPeriods.map((record) => [record.id, record]),
  );
  const entries = new Map(stored.entries.map((record) => [record.id, record]));
  const fixedAssets = new Map(
    stored.fixedAssets.map((record) => [record.id, record]),
  );
  const writes: string[] = [];
  const lastNumbers = new Map<string, number>();
  let lastLineNumber = 0;

  const newId = (prefix: string, taken: ReadonlyMap<string, unknown>) => {
    let number = lastNumbers.get(prefix) ?? 0;
    let id = `${prefix}-${(number += 1)}`;
    while (taken.has(id)) id = `${prefix}-${(number += 1)}`;
    lastNumbers.set(prefix, number);
    return id;
  };
  const write =
    <Args extends unknown[], Result>(
      name: string,
      operation: (...args: Args) => Promise<Result>,
    ) =>
    (...args: Args): Promise<Result> => {
      writes.push(name);
      return operation(...args);
    };
  const found = <Value>(
    records: ReadonlyMap<string, Value>,
    kind: string,
    id: string,
  ): Value => {
    const record = records.get(id);
    if (record == null) throw new Error(`${kind} not found: ${id}`);
    return record;
  };
  const savedPeriod = (record: FiscalPeriodDbRecord) => {
    fiscalPeriods.set(record.id, record);
    return record;
  };
  const savedEntry = (record: EntryDbRecord) => {
    entries.set(record.id, record);
    return record;
  };
  const savedAsset = (record: FixedAssetDbRecord) => {
    fixedAssets.set(record.id, record);
    return record;
  };
  const entryContent = (input: EntryDbUpsertInput) => ({
    date: input.date,
    description: input.description,
    localId: input.localId,
    businessRate: input.businessRate,
    lines: input.lines.map((line) => ({
      ...line,
      id: `line-${(lastLineNumber += 1)}`,
    })),
  });
  const newEntry = (
    userId: string,
    fiscalPeriodId: string,
    input: EntryDbUpsertInput,
  ) =>
    savedEntry({
      id: newId("entry", entries),
      userId,
      fiscalPeriodId,
      ...entryContent(input),
      createdAt: TEST_TIMESTAMP,
      updatedAt: TEST_TIMESTAMP,
    });
  const updatedEntry = (id: string, input: EntryDbUpsertInput) =>
    savedEntry({
      ...found(entries, "entry", id),
      ...entryContent(input),
      updatedAt: TEST_TIMESTAMP,
    });
  const removeGeneratedEntries = (fiscalPeriodId: string) => {
    for (const record of [...entries.values()]) {
      if (
        record.fiscalPeriodId === fiscalPeriodId &&
        record.localId?.startsWith(VIRTUAL_ENTRY_LOCAL_ID_PREFIX) === true
      ) {
        entries.delete(record.id);
      }
    }
  };
  const movedPeriod = (
    id: string,
    phase: FiscalPeriodDbRecord["phase"],
  ): FiscalPeriodDbRecord =>
    savedPeriod({
      ...found(fiscalPeriods, "fiscal period", id),
      phase,
      updatedAt: TEST_TIMESTAMP,
    });

  return {
    writes,
    fiscalPeriods: {
      async getAll(userId) {
        return [...fiscalPeriods.values()].filter(
          (record) => record.userId === userId,
        );
      },
      async getById(id) {
        return fiscalPeriods.get(id) ?? null;
      },
      create: write("fiscalPeriods.create", async (userId, input) =>
        savedPeriod({
          id: newId("fp", fiscalPeriods),
          userId,
          name: input.name,
          startDate: input.startDate,
          endDate: input.endDate,
          phase: "pre_opening",
          archiveStatus: "active",
          archivedAt: null,
          openingBalancesCompleted: false,
          documentsReceivedCompleted: false,
          masterSetId: masterSetForStartDate(input.startDate).id,
          opening: { balanceLines: [], journals: [] },
          createdAt: TEST_TIMESTAMP,
          updatedAt: TEST_TIMESTAMP,
        }),
      ),
      createNext: write(
        "fiscalPeriods.createNext",
        unsupported("fiscalPeriods.createNext"),
      ),
      applyCarryover: write(
        "fiscalPeriods.applyCarryover",
        unsupported("fiscalPeriods.applyCarryover"),
      ),
      applyCarryoverFromArchive: write(
        "fiscalPeriods.applyCarryoverFromArchive",
        unsupported("fiscalPeriods.applyCarryoverFromArchive"),
      ),
      importArchived: write(
        "fiscalPeriods.importArchived",
        async (userId, input) => {
          const period = savedPeriod({
            id: newId("fp", fiscalPeriods),
            userId,
            ...input.fiscalPeriod,
            archiveStatus: "active",
            archivedAt: null,
            createdAt: TEST_TIMESTAMP,
            updatedAt: TEST_TIMESTAMP,
          });
          for (const entry of input.entries) {
            newEntry(userId, period.id, entry);
          }
          for (const asset of input.fixedAssets) {
            savedAsset({
              id: newId("asset", fixedAssets),
              userId,
              fiscalPeriodId: period.id,
              ...asset,
              createdAt: TEST_TIMESTAMP,
              updatedAt: TEST_TIMESTAMP,
            });
          }
          return period;
        },
      ),
      patch: write("fiscalPeriods.patch", async (id, patch) => {
        const current = found(fiscalPeriods, "fiscal period", id);
        const { openingBalanceLines, ...fields } = patch;
        return savedPeriod({
          ...current,
          ...namedFields(fields),
          opening:
            openingBalanceLines === undefined
              ? current.opening
              : { ...current.opening, balanceLines: openingBalanceLines },
          updatedAt: TEST_TIMESTAMP,
        });
      }),
      start: write("fiscalPeriods.start", async (id) =>
        movedPeriod(id, "journalizing"),
      ),
      remove: write("fiscalPeriods.remove", async (id) => {
        fiscalPeriods.delete(id);
        for (const records of [entries, fixedAssets]) {
          for (const record of [...records.values()]) {
            if (record.fiscalPeriodId === id) records.delete(record.id);
          }
        }
      }),
    },
    entries: {
      async getAll(fiscalPeriodId) {
        return [...entries.values()].filter(
          (record) => record.fiscalPeriodId === fiscalPeriodId,
        );
      },
      async getById(id) {
        return entries.get(id) ?? null;
      },
      create: write("entries.create", async (userId, fiscalPeriodId, input) =>
        newEntry(userId, fiscalPeriodId, input),
      ),
      update: write("entries.update", async (id, input) =>
        updatedEntry(id, input),
      ),
      remove: write("entries.remove", async (id) => {
        entries.delete(id);
      }),
      importMany: write(
        "entries.importMany",
        async (userId, fiscalPeriodId, inputs) =>
          inputs.map((input) => newEntry(userId, fiscalPeriodId, input)),
      ),
      applyChanges: write(
        "entries.applyChanges",
        async (userId, fiscalPeriodId, changes) => {
          for (const id of changes.removeIds) entries.delete(id);
          for (const { id, input } of changes.updates) updatedEntry(id, input);
          for (const input of changes.creates) {
            newEntry(userId, fiscalPeriodId, input);
          }
        },
      ),
    },
    fixedAssets: {
      async getAll(fiscalPeriodId) {
        return [...fixedAssets.values()].filter(
          (record) => record.fiscalPeriodId === fiscalPeriodId,
        );
      },
      async getById(id) {
        return fixedAssets.get(id) ?? null;
      },
      create: write(
        "fixedAssets.create",
        async (userId, fiscalPeriodId, input) =>
          savedAsset({
            id: newId("asset", fixedAssets),
            userId,
            fiscalPeriodId,
            ...input,
            status: "active",
            disposalDate: null,
            disposalPrice: null,
            disposalProceedsTo: null,
            createdAt: TEST_TIMESTAMP,
            updatedAt: TEST_TIMESTAMP,
          }),
      ),
      patch: write("fixedAssets.patch", async (id, patch) =>
        savedAsset({
          ...found(fixedAssets, "fixed asset", id),
          ...namedFields(patch),
          updatedAt: TEST_TIMESTAMP,
        }),
      ),
      remove: write("fixedAssets.remove", async (id) => {
        fixedAssets.delete(id);
      }),
    },
    preClosings: {
      run: write("preClosings.run", async (fiscalPeriodId) =>
        movedPeriod(fiscalPeriodId, "pre_closing"),
      ),
      cancel: write("preClosings.cancel", async (fiscalPeriodId) => {
        removeGeneratedEntries(fiscalPeriodId);
        return movedPeriod(fiscalPeriodId, "journalizing");
      }),
    },
    closings: {
      run: write("closings.run", async (fiscalPeriodId, generated) => {
        const period = found(fiscalPeriods, "fiscal period", fiscalPeriodId);
        removeGeneratedEntries(fiscalPeriodId);
        for (const input of generated) {
          newEntry(period.userId, fiscalPeriodId, input);
        }
        return movedPeriod(fiscalPeriodId, "post_closing");
      }),
    },
  };
}
