import { describe, expect, it } from "vitest";

import type { FixedAssetDraft } from "../../domain/index.js";
import {
  FAKE_TODAY,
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
import { createWritableState } from "../shared/observable-state.js";
import { createOpenkkAssistStore } from "./assist-store.js";

const EQUIPMENT_DRAFT: FixedAssetDraft = {
  name: "パソコン",
  bookAccountId: "acct_equipment",
  acquisitionDate: "2026-02-01",
  acquisitionCost: "240,000",
  acquisitionPaidFrom: null,
  usefulLife: 4,
  depreciationRate: 0.25,
  openingBookValue: "",
  businessRateInput: "100",
  businessRate: 1,
  status: "active",
  disposalDate: null,
  disposalPrice: null,
  disposalProceedsTo: null,
};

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
  const today = createWritableState(FAKE_TODAY);
  const masterSets = createOpenkkMasterSetsStore({ app });
  const assist = createOpenkkAssistStore({ config, app, masterSets, today });
  app.start();
  masterSets.start();
  assist.start();
  await settle();
  return { app, assist, today };
}

describe("createOpenkkAssistStore", () => {
  it("says when the fixed assets of a period have been read", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { assist } = await startedStores(fake, "fp-1");

    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(true);
    expect(assist.getState().areFixedAssetsLoaded("fp-2")).toBe(false);
  });

  it("does not call the fixed assets loaded before the accounts are read", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const masterSets = holdFirstAnswer(fake.backend.masterData.getMasterSets);
    fake.backend.masterData.getMasterSets = masterSets.read;

    const { assist } = await startedStores(fake, "fp-1");

    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(false);
    masterSets.release();
    await settle();
    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(true);
  });

  it("does not call the fixed assets loaded while it reads them again", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { assist } = await startedStores(fake, "fp-1");
    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(true);

    assist.getState().reload();

    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(false);
    await settle();
    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(true);
  });

  it("reads again a fixed asset another device added, keeping the listed ones until the answer arrives", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { assist } = await startedStores(fake, "fp-1");
    await assist.getState().addFixedAsset("fp-1", EQUIPMENT_DRAFT);
    await fake.backend.fixedAssets.create("fp-1", {
      name: "カメラ",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 120_000,
      acquisitionPaidFrom: null,
      usefulLife: 5,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    const names = () =>
      assist
        .getState()
        .listFixedAssets("fp-1")
        .map((asset) => asset.name);

    const reading = assist.getState().reloadAndWait();
    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(true);
    expect(names()).toEqual(["パソコン"]);
    await reading;

    expect(names()).toEqual(["パソコン", "カメラ"]);
  });

  it("rejects the wait for a read that failed, and shows it as the load error", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { assist } = await startedStores(fake, "fp-1");
    const failure = new Error("offline");
    fake.rejectNext("fixedAssets.getAll", failure);

    await expect(assist.getState().reloadAndWait()).rejects.toBe(failure);
    expect(assist.getState().loadError).toBe(failure);
  });

  it("adds, changes and removes a fixed asset of the selected period", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { assist } = await startedStores(fake, "fp-1");

    const assetId = await assist
      .getState()
      .addFixedAsset("fp-1", EQUIPMENT_DRAFT);
    expect(assetId).not.toBeNull();
    const added = assist.getState().getFixedAsset(assetId!);
    expect(added?.accountName).toBe("工具器具備品");
    expect(fake.fixedAssets[0]?.acquisitionCost).toBe(240000);

    await assist.getState().updateFixedAsset(assetId!, {
      ...EQUIPMENT_DRAFT,
      name: "ノートパソコン",
    });
    expect(assist.getState().listFixedAssets("fp-1")[0]?.name).toBe(
      "ノートパソコン",
    );

    expect(await assist.getState().deleteFixedAsset(assetId!)).toBe(true);
    expect(assist.getState().listFixedAssets("fp-1")).toEqual([]);
  });

  it("saves the business rate typed as a percent as its share, both when it adds a fixed asset and when it changes one", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { assist } = await startedStores(fake, "fp-1");

    const assetId = await assist.getState().addFixedAsset("fp-1", {
      ...EQUIPMENT_DRAFT,
      businessRateInput: "80",
      businessRate: null,
    });
    expect(fake.fixedAssets[0]?.businessRate).toBe(0.8);

    await assist.getState().updateFixedAsset(assetId!, {
      ...EQUIPMENT_DRAFT,
      businessRateInput: "57.25",
      businessRate: null,
    });
    expect(fake.fixedAssets[0]?.businessRate).toBe(0.5725);
    expect(assist.getState().getFixedAsset(assetId!)?.businessRate).toBe(
      0.5725,
    );
  });

  it("drops an answer that a change made stale and reads the fixed assets again", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1" }),
      fakeFiscalPeriod({ id: "fp-2", name: "2027年" }),
    );
    await fake.backend.fixedAssets.create("fp-2", {
      name: "前からある車",
      acquisitionDate: "2025-04-01",
      acquisitionCost: 1_200_000,
      acquisitionPaidFrom: null,
      usefulLife: 6,
      depreciationMethod: "straight_line",
      openingBookValue: 1_049_700,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    const { app, assist } = await startedStores(fake, "fp-1");
    const held = holdFirstAnswer(fake.backend.fixedAssets.getAll);
    fake.backend.fixedAssets.getAll = held.read;

    app.getState().selectFiscalPeriod("fp-2");
    await settle();
    await assist.getState().addFixedAsset("fp-2", EQUIPMENT_DRAFT);
    held.release();
    await settle();

    expect(
      assist
        .getState()
        .listFixedAssets("fp-2")
        .map((asset) => asset.name)
        .sort(),
    ).toEqual(["パソコン", "前からある車"]);
  });

  it("adds a fixed asset to the period it is given, even after another period is selected", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1" }),
      fakeFiscalPeriod({
        id: "fp-2",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      }),
    );
    const { app, assist } = await startedStores(fake, "fp-1");

    app.getState().selectFiscalPeriod("fp-2");
    await settle();
    const assetId = await assist
      .getState()
      .addFixedAsset("fp-1", EQUIPMENT_DRAFT);

    expect(assetId).not.toBeNull();
    const added = await fake.backend.fixedAssets.getAll("fp-1");
    expect(added.map((asset) => asset.id)).toEqual([assetId]);
    expect(added[0]?.openingBookValue).toBeNull();
  });

  it("reads the fixed assets again after a carryover replaced them, without the screen asking", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({
        id: "fp-1",
        phase: "post_closing",
        documentsReceivedCompleted: true,
      }),
      fakeFiscalPeriod({
        id: "fp-2",
        name: "2027年",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      }),
    );
    const { app } = await startedStores(fake, "fp-2");
    await settle();
    fake.calls.length = 0;

    await app.getState().applyCarryoverToFiscalPeriod("fp-2", {
      sourceFiscalPeriodId: "fp-1",
      carryBalances: false,
      reversalEntryIds: null,
      carryFixedAssets: true,
    });
    await settle();

    expect(fake.calls).toContain("fixedAssets.getAll");
  });

  it("loads fixed assets again when the day changes", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { assist, today } = await startedStores(fake, "fp-1");
    await assist.getState().addFixedAsset("fp-1", EQUIPMENT_DRAFT);
    fake.calls.length = 0;

    today.setState(new Date(2026, 5, 16));
    await settle();

    expect(fake.calls).toContain("fixedAssets.getAll");
  });

  it("lists the reversals carried into the opening with account names", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({
        id: "fp-1",
        opening: {
          balanceLines: [],
          journals: [
            {
              id: "oc-entry-1-1",
              date: "2026-01-01",
              description: "再振替: 前期の未収",
              businessRate: 1,
              lines: [
                {
                  id: "oc-entry-1-1-b",
                  side: "debit",
                  bookAccountId: "acct_cash",
                  amount: 5_000,
                  partnerName: "",
                  taxCategoryId: "tax_out_of_scope",
                  businessCategoryId: "biz_none",
                },
                {
                  id: "oc-entry-1-1-p",
                  side: "credit",
                  bookAccountId: "acct_sales",
                  amount: 5_000,
                  partnerName: "",
                  taxCategoryId: "tax_out_of_scope",
                  businessCategoryId: "biz_none",
                },
              ],
            },
          ],
        },
      }),
    );
    const { assist } = await startedStores(fake, "fp-1");

    const [listed] = assist.getState().listOpeningCarryovers("fp-1");
    expect(listed?.description).toBe("再振替: 前期の未収");
    expect(listed?.lines.map((item) => item.accountName)).toEqual([
      "現金",
      "売上高",
    ]);
  });

  it("shows a failed fixed asset load until the next load succeeds", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const { assist } = await startedStores(fake, "fp-1");
    const failure = new Error("offline");
    fake.rejectNext("fixedAssets.getAll", failure);

    assist.getState().reload();
    await settle();
    expect(assist.getState().loadError).toBe(failure);
    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(false);

    assist.getState().reload();
    await settle();
    expect(assist.getState().loadError).toBeNull();
    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(true);
  });

  it("keeps a failed master load as the load error until a reload reads it", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const failure = new Error("offline");
    fake.rejectNext("masterData.getMasterSets", failure);
    const { assist } = await startedStores(fake, "fp-1");
    expect(assist.getState().loadError).toBe(failure);
    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(false);

    assist.getState().reload();
    await settle();
    expect(assist.getState().loadError).toBeNull();
    expect(assist.getState().areFixedAssetsLoaded("fp-1")).toBe(true);
  });
});
