import { describe, expect, it, vi } from "vitest";

import { createOpenkkBackendApi } from "@rubydogjp/openkk-backend-api";
import {
  bookFormat,
  openMemoryBook,
  MAX_BOOK_FILE_BYTES,
} from "@rubydogjp/openkk-db-shared/memory";
import {
  bookFileProblemMessage,
  buildFinalClosingPayload,
  createRecordsBookFiles,
  keepFiscalPeriodIdInBook,
  loadFiscalPeriodReportInput,
  loadJournalMaster,
  OpenkkBookFileError,
  OpenkkBookImportStoppedError,
  newFiscalPeriodIdInBook,
  resolveOpenkkHttpResponse,
  type OpenkkBackendPort,
  type OpenkkHttpEndpointKey,
} from "@rubydogjp/openkk-driver";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "@rubydogjp/openkk-embedded-backend-adapter";
import { createMemoryDb } from "@rubydogjp/openkk-db-shared/memory";

const BOOK_OWNER = "openkk-original-user";

async function emptyBackend(userId: string): Promise<OpenkkBackendPort> {
  return createOpenkkEmbeddedBackendAdapter(
    createOpenkkBackendApi((await createMemoryDb(null)).db, { userId }),
    reportUnexpectedFailureToConsole,
  );
}

async function backendWithPeriod(userId: string) {
  const backend = await emptyBackend(userId);
  const created = await backend.fiscalPeriods.create({
    name: "2026年分",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  await backend.fiscalPeriods.start(created.id);
  await backend.fiscalPeriods.patch(created.id, {
    openingBalancesCompleted: true,
  });
  await backend.entries.create(created.id, {
    date: "2026-03-01",
    description: "売上",
    localId: null,
    businessRate: 1,
    lines: [
      {
        side: "debit",
        bookAccountId: "acct_cash",
        amount: 1200,
        partnerName: "",
        taxCategoryId: "tax_out_of_scope",
        businessCategoryId: "biz_none",
      },
      {
        side: "credit",
        bookAccountId: "acct_sales",
        amount: 1200,
        partnerName: "",
        taxCategoryId: "tax_out_of_scope",
        businessCategoryId: "biz_none",
      },
    ],
  });
  await backend.fixedAssets.create(created.id, {
    name: "ノートパソコン",
    acquisitionDate: "2026-01-10",
    acquisitionCost: 240000,
    acquisitionPaidFrom: null,
    usefulLife: 4,
    depreciationMethod: "straight_line",
    openingBookValue: null,
    businessRate: 1,
    bookAccountId: "acct_equipment",
  });
  return { backend, fiscalPeriodId: created.id };
}

function bookFilesFor(
  backend: OpenkkBackendPort,
  fiscalPeriodIdInBook: (fiscalPeriodId: string) => string,
) {
  const delivered: Array<{ bytes: Uint8Array; fileName: string }> = [];
  const bookFiles = createRecordsBookFiles({
    backend,
    bookFormat,
    platform: {
      files: {
        save: () => {},
        saveBookFile: async (bytes, fileName) => {
          delivered.push({ bytes, fileName });
          return "saved";
        },
      },
    },
    bookOwnerUserId: BOOK_OWNER,
    fiscalPeriodIdInBook,
    now: () => Date.parse("2026-12-31T12:00:00.000Z"),
  });
  return { bookFiles, delivered };
}

describe("createRecordsBookFiles", () => {
  it("saves a period as a book that keeps its id and belongs to the book owner", async () => {
    const { backend, fiscalPeriodId } = await backendWithPeriod("cloud-user");
    const { bookFiles, delivered } = bookFilesFor(
      backend,
      keepFiscalPeriodIdInBook,
    );

    expect(await bookFiles.save(fiscalPeriodId)).toBe("saved");

    expect(delivered.map((file) => file.fileName)).toEqual(["2026年分.openkk"]);
    const book = await openMemoryBook(delivered[0]!.bytes);
    try {
      expect(book.listFiscalPeriodIds()).toEqual([fiscalPeriodId]);
      const [period] = await book.db.fiscalPeriods.getAll(BOOK_OWNER);
      expect(period?.name).toBe("2026年分");
      expect(period?.phase).toBe("journalizing");
      const entries = await book.db.entries.getAll(fiscalPeriodId);
      expect(entries.map((entry) => entry.description)).toEqual(["売上"]);
      expect(entries[0]?.lines.map((line) => line.amount)).toEqual([
        1200, 1200,
      ]);
      const assets = await book.db.fixedAssets.getAll(fiscalPeriodId);
      expect(assets.map((asset) => asset.name)).toEqual(["ノートパソコン"]);
      expect(book.lastChangedAt()).toBeGreaterThan(0);
      const [source] = (await backend.fiscalPeriods.getAll()).filter(
        (candidate) => candidate.id === fiscalPeriodId,
      );
      const sourceEntries = await backend.entries.getAll(fiscalPeriodId);
      const sourceAssets = await backend.fixedAssets.getAll(fiscalPeriodId);
      expect([period?.createdAt, period?.updatedAt]).toEqual([
        source?.createdAt,
        source?.updatedAt,
      ]);
      expect(
        [...entries, ...assets].map(({ createdAt, updatedAt }) => [
          createdAt,
          updatedAt,
        ]),
      ).toEqual(
        [...sourceEntries, ...sourceAssets].map(({ createdAt, updatedAt }) => [
          createdAt,
          updatedAt,
        ]),
      );
    } finally {
      book.close();
    }
  });

  it("saves a period from a server that answers in the shape of 26.3.1, without the version of accounts or where sale proceeds went", async () => {
    const { backend, fiscalPeriodId } = await backendWithPeriod("cloud-user");
    const answeredOverHttp = <Key extends OpenkkHttpEndpointKey>(
      key: Key,
      body: unknown,
    ) => resolveOpenkkHttpResponse(key, { status: 200, body });
    const releasedShape: OpenkkBackendPort = {
      ...backend,
      fiscalPeriods: {
        ...backend.fiscalPeriods,
        getAll: async () =>
          answeredOverHttp("fiscalPeriodsGetAll", {
            fiscalPeriods: (await backend.fiscalPeriods.getAll()).map(
              ({ masterSetId: _absent, ...released }) => released,
            ),
          }).fiscalPeriods,
      },
      fixedAssets: {
        ...backend.fixedAssets,
        getAll: async (id) =>
          answeredOverHttp("fixedAssetsGetAll", {
            fixedAssets: (await backend.fixedAssets.getAll(id)).map(
              ({ disposalProceedsTo: _absent, ...released }) => released,
            ),
          }).fixedAssets,
      },
    };
    const { bookFiles, delivered } = bookFilesFor(
      releasedShape,
      keepFiscalPeriodIdInBook,
    );

    expect(await bookFiles.save(fiscalPeriodId)).toBe("saved");

    const book = await openMemoryBook(delivered[0]!.bytes);
    try {
      const [period] = await book.db.fiscalPeriods.getAll(BOOK_OWNER);
      expect(period?.masterSetId).toBe("jp-2026");
      const assets = await book.db.fixedAssets.getAll(fiscalPeriodId);
      expect(assets.map((asset) => asset.disposalProceedsTo)).toEqual([null]);
    } finally {
      book.close();
    }
  });

  it("refuses to save a period whose book is larger than a book can be taken in, and saves nothing", async () => {
    const { backend, fiscalPeriodId } = await backendWithPeriod("cloud-user");
    const delivered: Uint8Array[] = [];
    const bookFiles = createRecordsBookFiles({
      backend,
      bookFormat: {
        ...bookFormat,
        write: async () => new Uint8Array(MAX_BOOK_FILE_BYTES + 1),
      },
      platform: {
        files: {
          save: () => {},
          saveBookFile: async (bytes) => {
            delivered.push(bytes);
            return "saved";
          },
        },
      },
      bookOwnerUserId: BOOK_OWNER,
      fiscalPeriodIdInBook: keepFiscalPeriodIdInBook,
      now: () => Date.parse("2026-12-31T12:00:00.000Z"),
    });

    const refused = await bookFiles.save(fiscalPeriodId).then(
      () => null,
      (error: unknown) => error,
    );

    expect(refused).toBeInstanceOf(OpenkkBookFileError);
    expect(bookFileProblemMessage(refused)).toBe(
      "この期間の帳簿は 64 MB を超えて取り込めない大きさなので、バックアップを保存しませんでした。仕訳は「エクスポート」で CSV に残せます",
    );
    expect(delivered).toEqual([]);
  });

  it("gives the period a new id in each book when asked, so unrelated books are not taken for the same period", async () => {
    const { backend, fiscalPeriodId } = await backendWithPeriod("demo-user");
    const { bookFiles, delivered } = bookFilesFor(
      backend,
      newFiscalPeriodIdInBook,
    );

    await bookFiles.save(fiscalPeriodId);
    await bookFiles.save(fiscalPeriodId);

    const idsInBooks: string[] = [];
    for (const file of delivered) {
      const book = await openMemoryBook(file.bytes);
      try {
        const [idInBook] = book.listFiscalPeriodIds();
        idsInBooks.push(idInBook!);
        expect(
          (await book.db.entries.getAll(idInBook!)).map(
            (entry) => entry.description,
          ),
        ).toEqual(["売上"]);
        expect(await book.db.fixedAssets.getAll(idInBook!)).toHaveLength(1);
      } finally {
        book.close();
      }
    }
    expect(new Set([fiscalPeriodId, ...idsInBooks]).size).toBe(3);
  });

  it("imports a saved book into another backend as a new period", async () => {
    const source = await backendWithPeriod("cloud-user");
    const saved = bookFilesFor(source.backend, keepFiscalPeriodIdInBook);
    await saved.bookFiles.save(source.fiscalPeriodId);
    const target = await emptyBackend("another-user");
    const { bookFiles } = bookFilesFor(target, keepFiscalPeriodIdInBook);

    const plan = await bookFiles.inspect(saved.delivered[0]!.bytes);
    expect(plan.items.map((item) => item.case)).toEqual(["new"]);
    const {
      fiscalPeriodIds: [importedId],
      allBooksStored,
    } = await plan.apply();
    expect(allBooksStored).toBe(true);

    const [period] = await target.fiscalPeriods.getAll();
    expect(period?.id).toBe(importedId);
    expect(period?.name).toBe("2026年分");
    expect(period?.archiveStatus).toBe("active");
    expect(period?.masterSetId).toBe("jp-2026");
    expect(await target.entries.getAll(importedId!)).toHaveLength(1);
    expect(await target.fixedAssets.getAll(importedId!)).toHaveLength(1);
  });

  it("brings back every value of a closed period and of the next one with its reversal, but the ids and times", async () => {
    const source = await emptyBackend("cloud-user");
    const created = await source.fiscalPeriods.create({
      name: "2025年分",
      startDate: "2025-01-01",
      endDate: "2025-12-31",
    });
    await source.fiscalPeriods.start(created.id);
    await source.fiscalPeriods.patch(created.id, {
      openingBalancesCompleted: true,
      openingBalanceLines: [
        { id: "a:現金", accountId: "a:現金", amount: 500_000 },
        { id: "a:工具器具備品", accountId: "a:工具器具備品", amount: 225_000 },
        { id: "l:元入金", accountId: "l:元入金", amount: 725_000 },
      ],
    });
    const line = (
      side: "debit" | "credit",
      bookAccountId: string,
      amount: number,
    ) => ({
      side,
      bookAccountId,
      amount,
      partnerName: "写す取引先",
      taxCategoryId: "tax_10",
      businessCategoryId: "biz_5",
    });
    const accrual = await source.entries.create(created.id, {
      date: "2025-12-31",
      description: "12月分の通信費",
      localId: "accrual-1",
      businessRate: 0.5,
      lines: [
        line("debit", "acct_communication", 12_000),
        line("credit", "acct_accrued_expense", 12_000),
      ],
    });
    const asset = await source.fixedAssets.create(created.id, {
      name: "前の年に買ったカメラ",
      acquisitionDate: "2024-04-01",
      acquisitionCost: 300_000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: 225_000,
      businessRate: 0.8,
      bookAccountId: "acct_equipment",
    });
    await source.fixedAssets.patch(created.id, asset.id, {
      status: "sold",
      disposalDate: "2025-06-30",
      disposalPrice: 150_000,
      disposalProceedsTo: "cash",
    });
    await source.preClosings.run(created.id);
    const preClosed = (await source.fiscalPeriods.getAll())[0]!;
    await source.closings.run(
      created.id,
      buildFinalClosingPayload(
        await loadFiscalPeriodReportInput(
          source,
          preClosed,
          new Date(2026, 1, 10),
        ),
        await loadJournalMaster(source, preClosed.masterSetId),
      ),
    );
    await source.fiscalPeriods.patch(created.id, {
      documentsReceivedCompleted: true,
    });
    await source.fiscalPeriods.createNext({
      sourceFiscalPeriodId: created.id,
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      carryBalances: true,
      reversalEntryIds: [accrual.id],
      carryFixedAssets: true,
    });
    const saved = bookFilesFor(source, keepFiscalPeriodIdInBook);
    const periods = await source.fiscalPeriods.getAll();
    for (const period of periods) await saved.bookFiles.save(period.id);
    const target = await emptyBackend("another-user");
    const { bookFiles } = bookFilesFor(target, keepFiscalPeriodIdInBook);
    for (const { bytes } of saved.delivered) {
      await (await bookFiles.inspect(bytes)).apply();
    }

    const valuesOf = async (backend: OpenkkBackendPort) =>
      Promise.all(
        (await backend.fiscalPeriods.getAll())
          .sort((left, right) => left.startDate.localeCompare(right.startDate))
          .map(async (period) => ({
            period: {
              ...period,
              id: "",
              userId: "",
              createdAt: "",
              updatedAt: "",
              opening: {
                balanceLines: [...period.opening.balanceLines].sort(
                  (left, right) => left.id.localeCompare(right.id),
                ),
                journals: period.opening.journals.map((journal) => ({
                  ...journal,
                  id: "",
                  lines: journal.lines.map((item) => ({ ...item, id: "" })),
                })),
              },
            },
            entries: (await backend.entries.getAll(period.id))
              .map((entry) => ({
                ...entry,
                id: "",
                fiscalPeriodId: "",
                userId: "",
                createdAt: "",
                updatedAt: "",
                lines: entry.lines.map((item) => ({ ...item, id: "" })),
              }))
              .sort((left, right) =>
                `${left.date}${left.localId}`.localeCompare(
                  `${right.date}${right.localId}`,
                ),
              ),
            fixedAssets: (await backend.fixedAssets.getAll(period.id)).map(
              (stored) => ({
                ...stored,
                id: "",
                fiscalPeriodId: "",
                userId: "",
                createdAt: "",
                updatedAt: "",
              }),
            ),
          })),
      );
    const before = await valuesOf(source);

    expect(before.map(({ period }) => period.phase)).toEqual([
      "post_closing",
      "pre_opening",
    ]);
    expect(before[1]?.period.opening.journals).toHaveLength(1);
    expect(await valuesOf(target)).toEqual(before);
  });

  it("refuses a book whose dates overlap an existing period", async () => {
    const source = await backendWithPeriod("cloud-user");
    const { bookFiles, delivered } = bookFilesFor(
      source.backend,
      keepFiscalPeriodIdInBook,
    );
    await bookFiles.save(source.fiscalPeriodId);

    const plan = await bookFiles.inspect(delivered[0]!.bytes);

    expect(plan.items).toEqual([
      {
        fiscalPeriodId: source.fiscalPeriodId,
        fiscalPeriodName: "2026年分",
        case: "overlapping",
        existingFiscalPeriodId: source.fiscalPeriodId,
        existingFiscalPeriodName: "2026年分",
      },
    ]);
    await expect(plan.apply()).rejects.toThrow(
      "apply() was called on an import plan that reviewBookImport blocks",
    );
    expect(await source.backend.fiscalPeriods.getAll()).toHaveLength(1);
  });

  it("refuses a book when a period overlapping it is made after the review, and adds nothing", async () => {
    const source = await backendWithPeriod("cloud-user");
    const saved = bookFilesFor(source.backend, keepFiscalPeriodIdInBook);
    await saved.bookFiles.save(source.fiscalPeriodId);
    const target = await emptyBackend("another-user");
    const { bookFiles } = bookFilesFor(target, keepFiscalPeriodIdInBook);
    const plan = await bookFiles.inspect(saved.delivered[0]!.bytes);
    expect(plan.items.map((item) => item.case)).toEqual(["new"]);

    const madeMeanwhile = await target.fiscalPeriods.create({
      name: "別の窓で作った期間",
      startDate: "2026-06-01",
      endDate: "2027-05-31",
    });

    await expect(plan.apply()).rejects.toMatchObject({ statusCode: 409 });
    expect(
      (await target.fiscalPeriods.getAll()).map((period) => period.id),
    ).toEqual([madeMeanwhile.id]);
  });

  async function twoYearBook() {
    const book = await openMemoryBook(null);
    const writer = createOpenkkEmbeddedBackendAdapter(
      createOpenkkBackendApi(book.db, { userId: BOOK_OWNER }),
      reportUnexpectedFailureToConsole,
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (const year of [2026, 2027]) {
        vi.setSystemTime(Date.UTC(year, 0, 1));
        const created = await writer.fiscalPeriods.create({
          name: `${year}年分`,
          startDate: `${year}-01-01`,
          endDate: `${year}-12-31`,
        });
        await writer.fiscalPeriods.start(created.id);
      }
    } finally {
      vi.useRealTimers();
    }
    return book.exportBytes();
  }

  async function blockTheSecondYear(target: OpenkkBackendPort) {
    return target.fiscalPeriods.create({
      name: "別の窓で作った期間",
      startDate: "2027-06-01",
      endDate: "2028-05-31",
    });
  }

  it("takes in none of the periods when one further on in the file cannot come in, so the same file can be opened again", async () => {
    const bytes = await twoYearBook();
    const target = await emptyBackend("another-user");
    const { bookFiles } = bookFilesFor(target, keepFiscalPeriodIdInBook);
    const plan = await bookFiles.inspect(bytes);
    expect(
      plan.items.map((item) => [item.fiscalPeriodName, item.case]),
    ).toEqual([
      ["2026年分", "new"],
      ["2027年分", "new"],
    ]);
    const blocking = await blockTheSecondYear(target);

    const stopped = await plan.apply().then(
      () => null,
      (error: unknown) => error,
    );

    expect(stopped).not.toBeInstanceOf(OpenkkBookImportStoppedError);
    expect(bookFileProblemMessage(stopped)).toBe(
      "ほかの会計期間と日付が重なっています",
    );
    expect(
      (await target.fiscalPeriods.getAll()).map((period) => period.name),
    ).toEqual(["別の窓で作った期間"]);

    await target.fiscalPeriods.remove(blocking.id);
    const again = await bookFiles.inspect(bytes);
    expect(again.items.map((item) => item.case)).toEqual(["new", "new"]);
    await again.apply();
    expect(
      (await target.fiscalPeriods.getAll()).map((period) => period.name).sort(),
    ).toEqual(["2026年分", "2027年分"]);
  });

  it("says how many periods came in when it cannot take them out again", async () => {
    const bytes = await twoYearBook();
    const target = await emptyBackend("another-user");
    const unremovable: OpenkkBackendPort = {
      ...target,
      fiscalPeriods: {
        ...target.fiscalPeriods,
        remove: () => Promise.reject(new Error("offline")),
      },
    };
    const { bookFiles } = bookFilesFor(unremovable, keepFiscalPeriodIdInBook);
    const plan = await bookFiles.inspect(bytes);
    await blockTheSecondYear(target);

    const stopped = await plan.apply().then(
      () => null,
      (error: unknown) => error,
    );

    expect(stopped).toBeInstanceOf(OpenkkBookImportStoppedError);
    expect(bookFileProblemMessage(stopped)).toBe(
      "2 件のうち 1 件を取り込みました。「2027年分」は取り込めませんでした (ほかの会計期間と日付が重なっています)。",
    );
    expect(
      (await target.fiscalPeriods.getAll()).map((period) => period.name).sort(),
    ).toEqual(["2026年分", "別の窓で作った期間"].sort());
  });

  it("reports a file that is not a book", async () => {
    const { bookFiles } = bookFilesFor(
      await emptyBackend("cloud-user"),
      keepFiscalPeriodIdInBook,
    );

    await expect(
      bookFiles.inspect(new TextEncoder().encode("not a book")),
    ).rejects.toMatchObject({ problem: "not_a_book" });
  });

  it("reports a file larger than a book can be as not a book", async () => {
    const { bookFiles } = bookFilesFor(
      await emptyBackend("cloud-user"),
      keepFiscalPeriodIdInBook,
    );

    await expect(
      bookFiles.inspect(new Uint8Array(MAX_BOOK_FILE_BYTES + 1)),
    ).rejects.toMatchObject({ problem: "not_a_book" });
  });

  it("reports a book whose records break the rules as not a book", async () => {
    const { backend, fiscalPeriodId } = await backendWithPeriod("cloud-user");
    const { bookFiles, delivered } = bookFilesFor(
      backend,
      keepFiscalPeriodIdInBook,
    );
    await bookFiles.save(fiscalPeriodId);
    const broken = withStoredPhaseMisspelled(delivered[0]!.bytes);

    await expect(bookFiles.inspect(broken)).rejects.toMatchObject({
      problem: "not_a_book",
    });
  });
});

function withStoredPhaseMisspelled(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes);
  const index = new TextDecoder("latin1")
    .decode(copy)
    .indexOf('"phase":"journalizing"');
  expect(index).toBeGreaterThan(0);
  copy.set(new TextEncoder().encode('"phase":"journalizinG"'), index);
  return copy;
}
