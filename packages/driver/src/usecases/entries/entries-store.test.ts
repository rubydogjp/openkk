import { describe, expect, it } from "vitest";

import type { EntryLine } from "../../domain/index.js";
import {
  fakeBackend,
  fakeConfig,
  fakeFiscalPeriod,
  fakeStorage,
  holdFirstAnswer,
  settle,
  type FakeBackend,
} from "../../../test-support/fake-backend.js";
import { createOpenkkAppStore } from "../session/app-store.js";
import { createOpenkkMasterSetsStore } from "../records/master-sets-store.js";
import { createOpenkkEntriesStore, type EntryDraft } from "./entries-store.js";

function line(
  side: EntryLine["side"],
  accountName: string,
  bookAccountId: string,
): EntryLine {
  return {
    id: null,
    side,
    accountName,
    accountType: side === "debit" ? "asset" : "revenue",
    amount: "1,200",
    bookAccountId,
    partnerName: "取引先",
    taxCategoryId: "tax_out_of_scope",
    taxCategoryName: null,
    businessCategoryId: "biz_none",
    businessCategoryName: null,
  };
}

const SALES_DRAFT: EntryDraft = {
  date: "2026-03-01",
  description: "売上",
  businessRateInput: "100",
  businessRate: 1,
  lines: [
    line("debit", "現金", "acct_cash"),
    line("credit", "売上高", "acct_sales"),
  ],
};

function storedEntry(fake: FakeBackend, fiscalPeriodId: string, date: string) {
  const id = `stored-${fake.entries.length + 1}`;
  fake.entries.push({
    id,
    userId: "user-1",
    fiscalPeriodId,
    date,
    description: "保存済み",
    localId: null,
    businessRate: 1,
    lines: [
      {
        id: `${id}-d`,
        side: "debit",
        bookAccountId: "acct_cash",
        amount: 500,
        partnerName: "",
        taxCategoryId: "tax_out_of_scope",
        businessCategoryId: "biz_none",
      },
      {
        id: `${id}-c`,
        side: "credit",
        bookAccountId: "acct_sales",
        amount: 500,
        partnerName: "",
        taxCategoryId: "tax_out_of_scope",
        businessCategoryId: "biz_none",
      },
    ],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  return id;
}

async function startedStores(
  fake: FakeBackend,
  selectedFiscalPeriodId: string,
) {
  const config = fakeConfig({});
  const app = createOpenkkAppStore({
    config,
    backend: fake.backend,
    storage: fakeStorage({ "test.fiscal_period_id": selectedFiscalPeriodId }),
  });
  const masterSets = createOpenkkMasterSetsStore({ app });
  const entries = createOpenkkEntriesStore({ config, app, masterSets });
  app.start();
  masterSets.start();
  entries.start();
  await settle();
  return { app, entries };
}

describe("createOpenkkEntriesStore", () => {
  it("loads the selected period's entries with account names from the master", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    storedEntry(fake, "fp-1", "2026-01-05");

    const { entries } = await startedStores(fake, "fp-1");

    const listed = entries.getState().listFiscalPeriodEntries("fp-1");
    expect(listed.map((record) => record.date)).toEqual([
      "2026-01-05",
      "2026-02-10",
    ]);
    expect(listed[0]?.lines.map((item) => item.accountName)).toEqual([
      "現金",
      "売上高",
    ]);
    expect(
      entries.getState().accountOptions.map((option) => option.id),
    ).toEqual(["acct_cash", "acct_equipment", "acct_sales"]);
    expect(entries.getState().loadError).toBeNull();
  });

  it("loads the accounts before it reads the entries back when they were not loaded yet", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    fake.rejectNext("masterData.getMasterSets", new Error("offline"));
    const { entries } = await startedStores(fake, "fp-1");
    expect(entries.getState().loadError).not.toBeNull();

    const readBack = await entries.getState().reloadAndWait();

    expect(readBack[0]?.lines.map((item) => item.accountName)).toEqual([
      "現金",
      "売上高",
    ]);
    expect(entries.getState().loadError).toBeNull();
  });

  it("does not count the entries as loaded before the accounts are read", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    const masterSets = holdFirstAnswer(fake.backend.masterData.getMasterSets);
    fake.backend.masterData.getMasterSets = masterSets.read;

    const { entries } = await startedStores(fake, "fp-1");

    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(false);
    masterSets.release();
    await settle();
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);
    expect(
      entries.getState().listFiscalPeriodEntries("fp-1")[0]?.lines[0]
        ?.accountName,
    ).toBe("現金");
  });

  it("keeps the selected period loaded when a read-back of the period left before arrives late", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1" }),
      fakeFiscalPeriod({ id: "fp-2", name: "2027年" }),
    );
    const { app, entries } = await startedStores(fake, "fp-1");
    const lateRead = holdFirstAnswer(fake.backend.entries.getAll);
    fake.backend.entries.getAll = lateRead.read;

    const readingBack = entries.getState().reloadAndWait();
    app.getState().selectFiscalPeriod("fp-2");
    await settle();
    expect(entries.getState().isFiscalPeriodLoaded("fp-2")).toBe(true);
    lateRead.release();
    await readingBack;

    expect(entries.getState().isFiscalPeriodLoaded("fp-2")).toBe(true);
    expect(entries.getState().loadError).toBeNull();
  });

  it("offers the accounts of the newest version while no fiscal period is chosen", async () => {
    const fake = fakeBackend();
    const [firstSet] = fake.masterSets;
    fake.masterSets.push({
      ...firstSet!,
      id: "jp-2028",
      name: "2028年版",
      effectiveFrom: "2028-01-01",
      bookAccounts: firstSet!.bookAccounts.map((account) =>
        account.id === "acct_cash" ? { ...account, name: "現金預金" } : account,
      ),
    });

    const { app, entries } = await startedStores(fake, "fp-none");

    expect(app.getState().currentFiscalPeriod).toBeNull();
    expect(entries.getState().accountOptions.map(({ name }) => name)).toContain(
      "現金預金",
    );
  });

  it("reads the period's entries with the accounts of its version, again after the version is switched", async () => {
    const fake = fakeBackend();
    const [firstSet] = fake.masterSets;
    fake.masterSets.push({
      ...firstSet!,
      id: "jp-2028",
      name: "2028年版",
      effectiveFrom: "2028-01-01",
      bookAccounts: firstSet!.bookAccounts
        .filter((account) => account.id !== "acct_equipment")
        .map((account) =>
          account.id === "acct_cash"
            ? { ...account, name: "現金預金" }
            : account,
        ),
    });
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-01-05");
    const { app, entries } = await startedStores(fake, "fp-1");
    expect(entries.getState().masterSets.map(({ id }) => id)).toEqual([
      "jp-2026",
      "jp-2028",
    ]);
    expect(
      entries.getState().listFiscalPeriodEntries("fp-1")[0]?.lines[0]
        ?.accountName,
    ).toBe("現金");

    await app.getState().updateFiscalPeriod("fp-1", { masterSetId: "jp-2028" });
    await settle();

    expect(
      entries.getState().listFiscalPeriodEntries("fp-1")[0]?.lines[0]
        ?.accountName,
    ).toBe("現金預金");
    expect(
      entries.getState().accountOptions.map((option) => option.id),
    ).toEqual(["acct_cash", "acct_sales"]);
    expect(entries.getState().journalTableMaster.otherAccounts).toEqual([
      expect.objectContaining({ id: "acct_equipment" }),
    ]);
  });

  it("adds, changes and removes an entry in the shared list", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { entries } = await startedStores(fake, "fp-1");

    const createdId = await entries
      .getState()
      .createEntryFromDraft("fp-1", SALES_DRAFT);
    expect(entries.getState().getEntry(createdId)?.description).toBe("売上");
    expect(fake.entries[0]?.lines[0]?.amount).toBe(1200);

    await entries
      .getState()
      .saveEntry(createdId, { ...SALES_DRAFT, description: "売上 (直し)" });
    expect(entries.getState().getEntry(createdId)?.description).toBe(
      "売上 (直し)",
    );

    expect(await entries.getState().deleteEntry(createdId)).toBe(true);
    expect(entries.getState().getEntry(createdId)).toBeNull();
    expect(fake.entries).toEqual([]);
  });

  it("passes on a refused change or removal and keeps the entry as it was in the list", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const id = storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const before = entries.getState().listFiscalPeriodEntries("fp-1");
    const phaseChanged = Object.assign(new Error("phase changed"), {
      statusCode: 409,
    });
    const removedElsewhere = Object.assign(new Error("not found"), {
      statusCode: 404,
    });

    fake.rejectNext("entries.update", phaseChanged);
    await expect(entries.getState().saveEntry(id, SALES_DRAFT)).rejects.toBe(
      phaseChanged,
    );
    fake.rejectNext("entries.remove", removedElsewhere);
    await expect(entries.getState().deleteEntry(id)).rejects.toBe(
      removedElsewhere,
    );

    expect(entries.getState().listFiscalPeriodEntries("fp-1")).toEqual(before);
  });

  it("answers false for an entry it does not hold", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { entries } = await startedStores(fake, "fp-1");

    expect(await entries.getState().saveEntry("missing", SALES_DRAFT)).toBe(
      false,
    );
    expect(await entries.getState().deleteEntry("missing")).toBe(false);
  });

  it("follows the selected fiscal period", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1" }),
      fakeFiscalPeriod({
        id: "fp-2",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      }),
    );
    storedEntry(fake, "fp-2", "2027-04-01");
    const { app, entries } = await startedStores(fake, "fp-1");
    expect(entries.getState().listFiscalPeriodEntries("fp-2")).toEqual([]);
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);
    expect(entries.getState().isFiscalPeriodLoaded("fp-2")).toBe(false);

    app.getState().selectFiscalPeriod("fp-2");
    expect(entries.getState().isFiscalPeriodLoaded("fp-2")).toBe(false);
    await settle();
    expect(entries.getState().isFiscalPeriodLoaded("fp-2")).toBe(true);

    expect(
      entries
        .getState()
        .listFiscalPeriodEntries("fp-2")
        .map((record) => record.date),
    ).toEqual(["2027-04-01"]);
  });

  it("does not count the entries as loaded between the closing and the read-back of the entries the closing saved", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1", phase: "pre_closing" }),
    );
    storedEntry(fake, "fp-1", "2026-02-10");
    const { app, entries } = await startedStores(fake, "fp-1");
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);

    storedEntry(fake, "fp-1", "2026-12-31");
    app
      .getState()
      .syncFiscalPeriod(
        fakeFiscalPeriod({ id: "fp-1", phase: "post_closing" }),
      );

    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(false);
    await settle();
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);
    expect(
      entries
        .getState()
        .listFiscalPeriodEntries("fp-1")
        .map((record) => record.date),
    ).toEqual(["2026-02-10", "2026-12-31"]);
  });

  it("holds no entries for a period whose data was purged", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    const { app, entries } = await startedStores(fake, "fp-1");
    expect(entries.getState().listFiscalPeriodEntries("fp-1")).toHaveLength(1);

    app
      .getState()
      .syncFiscalPeriod(
        fakeFiscalPeriod({ id: "fp-1", archiveStatus: "purged" }),
      );
    await settle();

    expect(entries.getState().listFiscalPeriodEntries("fp-1")).toEqual([]);
    expect(await entries.getState().reloadAndWait()).toEqual([]);
  });

  it("shows a failed load until the next load succeeds", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { entries } = await startedStores(fake, "fp-1");
    const failure = new Error("offline");
    fake.rejectNext("entries.getAll", failure);

    entries.getState().reload();
    await settle();
    expect(entries.getState().loadError).toBe(failure);
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(false);

    entries.getState().reload();
    await settle();
    expect(entries.getState().loadError).toBeNull();
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);
  });

  it("reads the entries once when it is reloaded", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { entries } = await startedStores(fake, "fp-1");
    fake.calls.length = 0;

    entries.getState().reload();
    await settle();

    expect(fake.calls).toEqual(["entries.getAll"]);
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);
  });

  it("does not call a period loaded after its records were emptied, until it is read again", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    const { app, entries } = await startedStores(fake, "fp-1");
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);
    fake.fiscalPeriods.splice(
      0,
      1,
      fakeFiscalPeriod({ id: "fp-1", archiveStatus: "purged" }),
    );
    app.getState().reloadFiscalPeriods();
    await settle();
    expect(entries.getState().listFiscalPeriodEntries("fp-1")).toEqual([]);
    fake.fiscalPeriods.splice(0, 1, fakeFiscalPeriod({ id: "fp-1" }));
    const release = fake.holdNext("entries.getAll");

    app.getState().reloadFiscalPeriods();
    await settle();

    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(false);
    release();
    await settle();
    expect(entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);
    expect(entries.getState().listFiscalPeriodEntries("fp-1")).toHaveLength(1);
  });

  it("keeps a failed wait-for-reload as the load error", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { entries } = await startedStores(fake, "fp-1");
    const failure = new Error("offline");
    fake.rejectNext("entries.getAll", failure);

    await expect(entries.getState().reloadAndWait()).rejects.toBe(failure);
    expect(entries.getState().loadError).toBe(failure);

    await entries.getState().reloadAndWait();
    expect(entries.getState().loadError).toBeNull();
  });

  it("does not keep a failed wait-for-reload as the error of a period that is no longer selected", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1" }),
      fakeFiscalPeriod({ id: "fp-2", name: "2027年" }),
    );
    const { app, entries } = await startedStores(fake, "fp-1");
    const failure = new Error("offline");
    const read = fake.backend.entries.getAll;
    let failFirstRead = () => {};
    const firstReadFails = new Promise<void>((resolve) => {
      failFirstRead = resolve;
    });
    let first = true;
    fake.backend.entries.getAll = async (fiscalPeriodId) => {
      if (first) {
        first = false;
        await firstReadFails;
        throw failure;
      }
      return read(fiscalPeriodId);
    };

    const waiting = entries.getState().reloadAndWait();
    app.getState().selectFiscalPeriod("fp-2");
    await settle();
    failFirstRead();

    await expect(waiting).rejects.toBe(failure);
    expect(entries.getState().loadError).toBeNull();
  });

  it("reads the entries of a period selected while reloading took over loading the master", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1" }),
      fakeFiscalPeriod({ id: "fp-2", name: "2027年" }),
    );
    storedEntry(fake, "fp-2", "2026-01-05");
    const releaseFirstLoad = fake.holdNext("masterData.getMasterSets");
    const { app, entries } = await startedStores(fake, "fp-1");
    const releaseReload = fake.holdNext("masterData.getMasterSets");

    const waiting = entries.getState().reloadAndWait();
    await settle();
    app.getState().selectFiscalPeriod("fp-2");
    await settle();
    releaseReload();
    await waiting;
    releaseFirstLoad();
    await settle();

    expect(entries.getState().isFiscalPeriodLoaded("fp-2")).toBe(true);
    expect(entries.getState().listFiscalPeriodEntries("fp-2")).toHaveLength(1);
  });

  it("drops an answer that a change made stale and reads the entries again", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1" }),
      fakeFiscalPeriod({ id: "fp-2", name: "2027年" }),
    );
    storedEntry(fake, "fp-2", "2026-01-05");
    const { app, entries } = await startedStores(fake, "fp-1");
    const held = holdFirstAnswer(fake.backend.entries.getAll);
    fake.backend.entries.getAll = held.read;

    app.getState().selectFiscalPeriod("fp-2");
    await settle();
    await entries.getState().createEntryFromDraft("fp-2", SALES_DRAFT);
    held.release();
    await settle();

    expect(
      entries
        .getState()
        .listFiscalPeriodEntries("fp-2")
        .map((record) => record.description)
        .sort(),
    ).toEqual(["保存済み", "売上"]);
  });

  it("names the entry and the account it does not know, and takes nothing in", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const [existing] = entries.getState().listFiscalPeriodEntries("fp-1");
    const unknown = {
      ...existing!,
      id: "file-2",
      localId: null,
      lines: existing!.lines.map((line, index) =>
        index === 0
          ? { ...line, bookAccountId: null, accountName: "謎の科目" }
          : line,
      ),
    };

    await expect(
      entries
        .getState()
        .mergeFiscalPeriodEntries("fp-1", [
          { ...existing!, id: "file-1", localId: null },
          unknown,
        ]),
    ).rejects.toMatchObject({
      messageForUser:
        "2 件目の仕訳の勘定科目「謎の科目」が見つからないため取り込めませんでした",
    });
    expect(fake.entries).toHaveLength(1);
  });

  it("imports entries and reports how many were skipped", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const [existing] = entries.getState().listFiscalPeriodEntries("fp-1");

    const result = await entries
      .getState()
      .mergeFiscalPeriodEntries("fp-1", [existing!]);

    expect(result).toEqual({ imported: 1, skipped: 0 });
    expect(entries.getState().listFiscalPeriodEntries("fp-1")).toHaveLength(2);
  });

  it("counts as skipped an entry the backend left out because its number was stored meanwhile, so the counts add up to the file", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const [existing] = entries.getState().listFiscalPeriodEntries("fp-1");
    const importAll = fake.backend.entries.importMany;
    fake.backend.entries.importMany = (fiscalPeriodId, inputs) =>
      importAll(fiscalPeriodId, inputs.slice(0, 1));

    const result = await entries.getState().mergeFiscalPeriodEntries("fp-1", [
      { ...existing!, id: "file-1", localId: "A-1" },
      { ...existing!, id: "file-2", localId: "A-2" },
    ]);

    expect(result).toEqual({ imported: 1, skipped: 1 });
    expect(fake.entries).toHaveLength(2);
  });

  it("skips an entry whose number is the id of an entry made on screen, so a JSON backup taken in again does not double it", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const [existing] = entries.getState().listFiscalPeriodEntries("fp-1");

    const result = await entries
      .getState()
      .mergeFiscalPeriodEntries("fp-1", [
        { ...existing!, localId: existing!.id },
      ]);

    expect(result).toEqual({ imported: 0, skipped: 1 });
    expect(fake.entries).toHaveLength(1);
  });

  it("leaves out an entry numbered like one the closing makes, since the closing makes it again, without calling it a same entry skipped", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const [existing] = entries.getState().listFiscalPeriodEntries("fp-1");

    const result = await entries
      .getState()
      .mergeFiscalPeriodEntries("fp-1", [
        { ...existing!, localId: "virtual:business-rate-transfer" },
      ]);

    expect(result).toEqual({ imported: 0, skipped: 0 });
    expect(fake.entries).toHaveLength(1);
  });

  it("replaces the period's entries with one call that changes, adds and removes", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-01-05");
    storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const [removed, changed] = entries
      .getState()
      .listFiscalPeriodEntries("fp-1");
    fake.calls.length = 0;

    await entries.getState().applyJournalTableChanges("fp-1", {
      added: [{ ...removed!, id: "journal-table:new", description: "足す" }],
      changed: [
        { current: changed!, next: { ...changed!, description: "直す" } },
      ],
      removed: [removed!],
      unchangedCount: 0,
    });

    expect(fake.calls).toEqual([
      "entries.getAll",
      "entries.applyChanges",
      "entries.getAll",
    ]);
    expect(
      entries
        .getState()
        .listFiscalPeriodEntries("fp-1")
        .map((record) => record.description)
        .sort(),
    ).toEqual(["直す", "足す"]);
  });

  it("loses no entry, adds nothing and shows what is stored when a change fails", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-01-05");
    storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const [removed, changed] = entries
      .getState()
      .listFiscalPeriodEntries("fp-1");
    fake.calls.length = 0;
    fake.rejectNext("entries.applyChanges", new Error("offline"));

    await expect(
      entries.getState().applyJournalTableChanges("fp-1", {
        added: [{ ...removed!, id: "journal-table:new", description: "足す" }],
        changed: [
          { current: changed!, next: { ...changed!, description: "直す" } },
        ],
        removed: [removed!],
        unchangedCount: 0,
      }),
    ).rejects.toThrow("offline");

    expect(fake.calls).toEqual([
      "entries.getAll",
      "entries.applyChanges",
      "entries.getAll",
    ]);
    expect(
      entries
        .getState()
        .listFiscalPeriodEntries("fp-1")
        .map((record) => record.description)
        .sort(),
    ).toEqual(["保存済み", "保存済み"]);
  });

  it("passes on why the overwrite was refused, with nothing changed", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-01-05");
    storedEntry(fake, "fp-1", "2026-02-10");
    const { entries } = await startedStores(fake, "fp-1");
    const [removed, changed] = entries
      .getState()
      .listFiscalPeriodEntries("fp-1");
    fake.rejectNext("entries.applyChanges", {
      messageForDeveloper: "entry localId is too long",
      messageForUser: "仕訳番号は100文字までです",
      originalMessage: null,
      statusCode: 400,
      code: null,
    });

    await expect(
      entries.getState().applyJournalTableChanges("fp-1", {
        added: [{ ...removed!, id: "journal-table:new", description: "足す" }],
        changed: [
          { current: changed!, next: { ...changed!, description: "直す" } },
        ],
        removed: [removed!],
        unchangedCount: 0,
      }),
    ).rejects.toMatchObject({ messageForUser: "仕訳番号は100文字までです" });

    expect(fake.entries.map((entry) => entry.description)).toEqual([
      "保存済み",
      "保存済み",
    ]);
  });

  it("gives the same list of a period until its entries change, so screens can reuse what they built from it", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-01-05");
    const { entries } = await startedStores(fake, "fp-1");
    const first = entries.getState().listFiscalPeriodEntries("fp-1");

    expect(entries.getState().listFiscalPeriodEntries("fp-1")).toBe(first);
    await entries.getState().reloadAndWait();
    const reloaded = entries.getState().listFiscalPeriodEntries("fp-1");
    expect(reloaded).not.toBe(first);
    expect(reloaded.map((entry) => entry.id)).toEqual(
      first.map((entry) => entry.id),
    );
  });

  it("tells that the overwrite is done when only reading the entries back fails", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-01-05");
    const { entries } = await startedStores(fake, "fp-1");
    const [changed] = entries.getState().listFiscalPeriodEntries("fp-1");
    const getAll = fake.backend.entries.getAll;
    let reads = 0;
    fake.backend.entries.getAll = async (fiscalPeriodId) => {
      reads += 1;
      if (reads === 2) throw new Error("offline");
      return getAll(fiscalPeriodId);
    };

    const failure = await entries
      .getState()
      .applyJournalTableChanges("fp-1", {
        added: [],
        changed: [
          { current: changed!, next: { ...changed!, description: "直す" } },
        ],
        removed: [],
        unchangedCount: 0,
      })
      .then(
        () => null,
        (error: unknown) => error,
      );

    expect(failure).toMatchObject({
      messageForUser:
        "上書きしました。仕訳を読み込み直せなかったので、「再読み込み」を押してください。",
    });
    expect(fake.entries[0]?.description).toBe("直す");
    expect(entries.getState().loadError).not.toBeNull();
  });

  it("leaves the period selected meanwhile without a load error when reading back the overwritten one fails", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1" }),
      fakeFiscalPeriod({ id: "fp-2", name: "2027年" }),
    );
    storedEntry(fake, "fp-1", "2026-01-05");
    const { app, entries } = await startedStores(fake, "fp-1");
    const [changed] = entries.getState().listFiscalPeriodEntries("fp-1");
    const getAll = fake.backend.entries.getAll;
    let reads = 0;
    fake.backend.entries.getAll = async (fiscalPeriodId) => {
      reads += 1;
      if (reads === 2) {
        app.getState().selectFiscalPeriod("fp-2");
        await settle();
        throw new Error("offline");
      }
      return getAll(fiscalPeriodId);
    };

    await expect(
      entries.getState().applyJournalTableChanges("fp-1", {
        added: [],
        changed: [
          { current: changed!, next: { ...changed!, description: "直す" } },
        ],
        removed: [],
        unchangedCount: 0,
      }),
    ).rejects.toMatchObject({
      messageForUser:
        "上書きしました。仕訳を読み込み直せなかったので、「再読み込み」を押してください。",
    });
    await settle();

    expect(entries.getState().loadError).toBeNull();
  });

  it("changes nothing when the stored entries are not the ones the replacement was compared with", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    storedEntry(fake, "fp-1", "2026-01-05");
    const { entries } = await startedStores(fake, "fp-1");
    const [known] = entries.getState().listFiscalPeriodEntries("fp-1");
    storedEntry(fake, "fp-1", "2026-02-10");
    fake.calls.length = 0;

    await expect(
      entries.getState().applyJournalTableChanges("fp-1", {
        added: [],
        changed: [],
        removed: [known!],
        unchangedCount: 0,
      }),
    ).rejects.toThrow(/stored entries differ/);

    expect(fake.calls).toEqual(["entries.getAll", "entries.getAll"]);
    expect(fake.entries).toHaveLength(2);
    expect(entries.getState().listFiscalPeriodEntries("fp-1")).toHaveLength(2);
  });

  it("stops following the app after stop", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const config = fakeConfig({});
    const app = createOpenkkAppStore({
      config,
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    const masterSets = createOpenkkMasterSetsStore({ app });
    const entries = createOpenkkEntriesStore({ config, app, masterSets });
    app.start();
    masterSets.start();
    const stop = entries.start();
    await settle();
    expect(entries.getState().masterSets).toHaveLength(1);
    stop();
    fake.calls.length = 0;

    app.getState().selectFiscalPeriod("fp-1");
    await settle();

    expect(fake.calls).not.toContain("entries.getAll");
  });
});
