import { describe, expect, it } from "vitest";

import { createOpenkkBackendApi } from "./index.js";
import { MAX_FIXED_ASSET_USEFUL_LIFE_YEARS } from "@rubydogjp/openkk-engine";
import type {
  FiscalPeriodApiRecord,
  FixedAssetCreateInput,
  FixedAssetPatchInput,
} from "./contract.js";
import { fiscalPeriod } from "../test-support/api-records.js";
import { createFakeDb, type FakeDb } from "../test-support/fake-db.js";

describe("backend-api fixed assets", () => {
  it("rejects invalid acquisition dates before persisting", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "不正日付の資産",
        acquisitionDate: "2026-02-29",
        acquisitionCost: 180000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(/Fixed asset acquisition date is invalid/);

    expect(await backendApi.fixedAssets.getAll("fp-1")).toEqual([]);
  });

  it("rejects invalid fixed asset numbers before persisting", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "不正金額の資産",
        acquisitionDate: "2026-04-01",
        acquisitionCost: -1,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(
      /Fixed asset acquisition cost must be a positive integer/,
    );

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "ゼロ円の資産",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 0,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(
      /Fixed asset acquisition cost must be a positive integer/,
    );

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "小数円の資産",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 180000.5,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(/positive integer/);

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "不正耐用年数の資産",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 180000,
        acquisitionPaidFrom: null,
        usefulLife: 1.5,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(/Fixed asset useful life must be a positive integer/);

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "耐用年数が長すぎる資産",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 180000,
        acquisitionPaidFrom: null,
        usefulLife: MAX_FIXED_ASSET_USEFUL_LIFE_YEARS + 1,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(/useful life must not exceed 100 years/);

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "不正事業割合の資産",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 180000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: Infinity,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(/Fixed asset business rate must be between 0 and 1/);

    expect(await backendApi.fixedAssets.getAll("fp-1")).toEqual([]);
  });

  it("refuses a new or changed useful life of one year, but lets a stored one-year asset be renamed", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const chair = {
      name: "椅子",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 150000,
      acquisitionPaidFrom: null,
      usefulLife: 1,
      depreciationMethod: "straight_line" as const,
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    };

    await expect(
      backendApi.fixedAssets.create("fp-1", chair),
    ).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: "耐用年数は 2 年以上にしてください",
    });
    const twoYears = await backendApi.fixedAssets.create("fp-1", {
      ...chair,
      name: "棚",
      usefulLife: 2,
    });
    await expect(
      backendApi.fixedAssets.patch("fp-1", twoYears.id, { usefulLife: 1 }),
    ).rejects.toMatchObject({
      statusCode: 400,
      messageForUser: "耐用年数は 2 年以上にしてください",
    });
    const stored = await db.fixedAssets.create("user-1", "fp-1", {
      ...chair,
      depreciationRate: 1,
    });
    const renamed = await backendApi.fixedAssets.patch("fp-1", stored.id, {
      ...chair,
      name: "作業用の椅子",
    });

    expect(renamed.name).toBe("作業用の椅子");
    expect(renamed.usefulLife).toBe(1);
  });

  it("refuses an asset bought before April 2007 (old straight-line method), new or changed, and any change of a stored one", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const store = {
      name: "店舗",
      acquisitionDate: "2007-03-31",
      acquisitionCost: 3000000,
      acquisitionPaidFrom: null,
      usefulLife: 22,
      depreciationMethod: "straight_line" as const,
      openingBookValue: 1200000,
      businessRate: 1,
      bookAccountId: "acct_building",
    };
    const oldMethod = {
      statusCode: 400,
      messageForUser:
        "2007 年 3 月 31 日以前に取得した資産 (旧定額法) は登録できません。償却費は仕訳で入れてください。",
    };

    await expect(
      backendApi.fixedAssets.create("fp-1", store),
    ).rejects.toMatchObject(oldMethod);
    const firstDayOfTheMethod = await backendApi.fixedAssets.create("fp-1", {
      ...store,
      acquisitionDate: "2007-04-01",
    });
    await expect(
      backendApi.fixedAssets.patch("fp-1", firstDayOfTheMethod.id, {
        acquisitionDate: "2007-03-31",
      }),
    ).rejects.toMatchObject(oldMethod);
    const readFromThePreviousVersion = await db.fixedAssets.create(
      "user-1",
      "fp-1",
      { ...store, depreciationRate: 0.046 },
    );
    await expect(
      backendApi.fixedAssets.patch("fp-1", readFromThePreviousVersion.id, {
        name: "古い店舗",
      }),
    ).rejects.toMatchObject(oldMethod);
    await backendApi.fixedAssets.remove("fp-1", readFromThePreviousVersion.id);

    expect(
      (await backendApi.fixedAssets.getAll("fp-1")).map(
        (asset) => asset.acquisitionDate,
      ),
    ).toEqual(["2007-04-01"]);
  });

  it("stores the business rate of a fixed asset on the unit of one millionth, made or changed", async () => {
    const backendApi = createOpenkkBackendApi(assetsDb(fiscalPeriod({})), {
      userId: "user-1",
    });

    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "社用車",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 1_200_000,
      acquisitionPaidFrom: null,
      usefulLife: 6,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1 / 3,
      bookAccountId: "acct_vehicle",
    });
    const changed = await backendApi.fixedAssets.patch("fp-1", created.id, {
      businessRate: 2 / 3,
    });

    expect(created.businessRate).toBe(0.333333);
    expect(changed.businessRate).toBe(0.666667);
  });

  it("rejects unknown fixed asset enum values at the runtime boundary", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const invalidCreate = {
      name: "不正な償却方法",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "declining_balance",
      businessRate: 1,
      bookAccountId: "acct_equipment",
    } as unknown as FixedAssetCreateInput;

    await expect(
      backendApi.fixedAssets.create("fp-1", invalidCreate),
    ).rejects.toThrow(/depreciation method is invalid/);

    const created = await backendApi.fixedAssets.create("fp-1", {
      ...invalidCreate,
      depreciationMethod: "straight_line",
      openingBookValue: null,
    });
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "unknown",
      } as unknown as FixedAssetPatchInput),
    ).rejects.toThrow(/status is invalid/);
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        disposalDate: 20261201,
      } as unknown as FixedAssetPatchInput),
    ).rejects.toThrow(/disposal date is invalid/);
  });

  it("rejects invalid disposal dates before persisting", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "売却対象の資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "sold",
        disposalDate: "2026-13-01",
      }),
    ).rejects.toThrow(/Fixed asset disposal date is invalid/);

    expect((await backendApi.fixedAssets.getAll("fp-1"))[0]?.status).toBe(
      "active",
    );
  });

  it("rejects a disposal date before the acquisition date", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "売却対象の資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "sold",
        disposalDate: "2026-03-31",
        disposalPrice: 0,
      }),
    ).rejects.toThrow(/must not be before acquisition date/);

    expect((await backendApi.fixedAssets.getAll("fp-1"))[0]?.status).toBe(
      "active",
    );
  });

  it("rejects invalid disposal prices before persisting", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "売却対象の資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "sold",
        disposalDate: "2026-12-01",
        disposalPrice: -1,
      }),
    ).rejects.toThrow(
      /Fixed asset disposal price must be a non-negative safe integer/,
    );

    expect((await backendApi.fixedAssets.getAll("fp-1"))[0]?.status).toBe(
      "active",
    );
  });

  it("rejects marking a fixed asset sold/disposed without a disposal date", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "処分日なしの資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, { status: "sold" }),
    ).rejects.toThrow(/requires a disposal date/);
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, { status: "disposed" }),
    ).rejects.toThrow(/requires a disposal date/);

    expect((await backendApi.fixedAssets.getAll("fp-1"))[0]?.status).toBe(
      "active",
    );
  });

  it("takes the rate of the new useful life from the period's table, and checks a change made with it against that rate", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "三年前の複合機",
      acquisitionDate: "2023-01-01",
      acquisitionCost: 120_000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: 30_000,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    expect(created.depreciationRate).toBe(0.25);

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        usefulLife: 8,
        status: "retired",
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      messageForUser:
        "期末時点で償却が終わっていない固定資産は償却済みにできません",
    });
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, { usefulLife: 5 }),
    ).resolves.toMatchObject({ usefulLife: 5, depreciationRate: 0.2 });
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        depreciationRate: 0.5,
      } as never),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("allows marking a fixed asset retired without a disposal date", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "償却完了の資産",
      acquisitionDate: "2023-01-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: 45_000,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    const updated = await backendApi.fixedAssets.patch("fp-1", created.id, {
      status: "retired",
    });
    expect(updated.status).toBe("retired");
  });

  it("rejects retiring an asset before it reaches memorandum value", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "償却途中の資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, { status: "retired" }),
    ).rejects.toThrow(/cannot be retired before it reaches memorandum value/);
    expect((await backendApi.fixedAssets.getAll("fp-1"))[0]?.status).toBe(
      "active",
    );
  });

  it("rejects disposal data for statuses that do not use it", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "状態整合性を確認する資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "retired",
        disposalDate: "2026-12-01",
      }),
    ).rejects.toThrow(/must not have a disposal date/);

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "disposed",
        disposalDate: "2026-12-01",
        disposalPrice: 1000,
      }),
    ).rejects.toThrow(/must not have a disposal price/);

    expect((await backendApi.fixedAssets.getAll("fp-1"))[0]?.status).toBe(
      "active",
    );
  });

  it("keeps where the proceeds of a sale went, and refuses a destination for anything but a sale", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "売る資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "disposed",
        disposalDate: "2026-12-01",
        disposalProceedsTo: "cash",
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "sold",
        disposalDate: "2026-12-01",
        disposalPrice: 1000,
        disposalProceedsTo: "pocket" as never,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });

    const sold = await backendApi.fixedAssets.patch("fp-1", created.id, {
      status: "sold",
      disposalDate: "2026-12-01",
      disposalPrice: 1000,
      disposalProceedsTo: "owner",
    });
    expect(sold.disposalProceedsTo).toBe("owner");
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "active",
        disposalDate: null,
        disposalPrice: null,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    const reverted = await backendApi.fixedAssets.patch("fp-1", created.id, {
      status: "active",
      disposalDate: null,
      disposalPrice: null,
      disposalProceedsTo: null,
    });
    expect(reverted.disposalProceedsTo).toBeNull();
  });

  it("renames a sold fixed asset and keeps its sale, its terms and its account", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "売った車",
      acquisitionDate: "2025-04-01",
      acquisitionCost: 1_200_000,
      acquisitionPaidFrom: null,
      usefulLife: 6,
      depreciationMethod: "straight_line",
      openingBookValue: 1_049_700,
      businessRate: 0.8,
      bookAccountId: "acct_vehicle",
    });
    const sold = await backendApi.fixedAssets.patch("fp-1", created.id, {
      status: "sold",
      disposalDate: "2026-09-30",
      disposalPrice: 500_000,
      disposalProceedsTo: "bank",
    });

    const renamed = await backendApi.fixedAssets.patch("fp-1", created.id, {
      name: "売った社用車",
    });

    expect(renamed).toEqual({ ...sold, name: "売った社用車" });
    expect(await backendApi.fixedAssets.getAll("fp-1")).toEqual([renamed]);
  });

  it("rejects future acquisitions and out-of-period disposals", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "future asset",
        acquisitionDate: "2027-01-01",
        acquisitionCost: 180000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(/must not be after fiscal period end/);

    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "asset",
      acquisitionDate: "2025-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: 146_250,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        status: "sold",
        disposalDate: "2025-12-31",
        disposalPrice: 0,
      }),
    ).rejects.toThrow(/disposal date .* must be within fiscal period/);
  });

  it("rejects unknown and non-fixed-asset book accounts", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const input = {
      name: "asset",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line" as const,
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "unknown-account",
    };

    await expect(backendApi.fixedAssets.create("fp-1", input)).rejects.toThrow(
      /must be a depreciable account/,
    );
    await expect(
      backendApi.fixedAssets.create("fp-1", {
        ...input,
        bookAccountId: "acct_cash",
      }),
    ).rejects.toThrow(/must be a depreciable account/);
  });

  it("takes only depreciable accounts for a new asset or a changed account, and refuses any change of a stored asset on another account, which stays outside the ledger", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const input = {
      name: "土地",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line" as const,
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_land",
    };

    await expect(backendApi.fixedAssets.create("fp-1", input)).rejects.toThrow(
      /must be a depreciable account/,
    );
    const created = await backendApi.fixedAssets.create("fp-1", {
      ...input,
      name: "車",
      bookAccountId: "acct_vehicle",
    });
    await expect(
      backendApi.fixedAssets.patch("fp-1", created.id, {
        bookAccountId: "acct_land",
      }),
    ).rejects.toThrow(/must be a depreciable account/);

    const stored = await db.fixedAssets.create("user-1", "fp-1", {
      ...input,
      depreciationRate: 0.25,
      name: "前の版で入れた土地",
    });
    await expect(
      backendApi.fixedAssets.patch("fp-1", stored.id, {
        name: "土地 (自宅兼)",
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      messageForUser:
        "減価償却しない科目の資産は直せません。売却・廃棄は仕訳で入れてください。",
    });
  });

  it("rejects fixed asset changes in a fiscal period whose data was purged", async () => {
    const db = assetsDb(fiscalPeriod({ archiveStatus: "purged" }));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });

    await expect(
      backendApi.fixedAssets.create("fp-1", {
        name: "purged asset",
        acquisitionDate: "2026-04-01",
        acquisitionCost: 180000,
        acquisitionPaidFrom: null,
        usefulLife: 4,
        depreciationMethod: "straight_line",
        openingBookValue: null,
        businessRate: 1,
        bookAccountId: "acct_equipment",
      }),
    ).rejects.toThrow(
      /Fiscal period fp-1 cannot create fixed asset after its data was purged/,
    );

    expect(await db.fixedAssets.getAll("fp-1")).toEqual([]);
  });

  it("rejects fixed asset mutations after final closing", async () => {
    const db = assetsDb(fiscalPeriod({ phase: "post_closing" }));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const asset = {
      name: "closed asset",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line" as const,
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    };
    const stored = await db.fixedAssets.create("user-1", "fp-1", {
      ...asset,
      depreciationRate: 0.25,
    });

    await expect(backendApi.fixedAssets.create("fp-1", asset)).rejects.toThrow(
      /cannot create fixed asset from phase post_closing/,
    );
    await expect(
      backendApi.fixedAssets.patch("fp-1", stored.id, { name: "renamed" }),
    ).rejects.toThrow(/cannot update fixed asset from phase post_closing/);
    await expect(
      backendApi.fixedAssets.remove("fp-1", stored.id),
    ).rejects.toThrow(/cannot delete fixed asset from phase post_closing/);

    expect(await backendApi.fixedAssets.getAll("fp-1")).toEqual([stored]);
  });

  it("deletes a fixed asset only when it belongs to the requested fiscal period", async () => {
    const db = assetsDb(fiscalPeriod({}));
    const backendApi = createOpenkkBackendApi(db, { userId: "user-1" });
    const created = await backendApi.fixedAssets.create("fp-1", {
      name: "削除対象の資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: 180000,
      acquisitionPaidFrom: null,
      usefulLife: 4,
      depreciationMethod: "straight_line",
      openingBookValue: null,
      businessRate: 1,
      bookAccountId: "acct_equipment",
    });

    await expect(
      backendApi.fixedAssets.remove("fp-other", created.id),
    ).rejects.toThrow(/Fiscal period fp-other not found/);
    await expect(
      backendApi.fixedAssets.remove("fp-2", created.id),
    ).rejects.toMatchObject({
      statusCode: 404,
      messageForDeveloper: `Fixed asset ${created.id} not found in fiscal period fp-2`,
    });
    expect(await backendApi.fixedAssets.getAll("fp-1")).toHaveLength(1);

    await backendApi.fixedAssets.remove("fp-1", created.id);
    expect(await backendApi.fixedAssets.getAll("fp-1")).toEqual([]);
  });
});

function assetsDb(period: FiscalPeriodApiRecord): FakeDb {
  return createFakeDb({
    fiscalPeriods: [
      period,
      fiscalPeriod({
        id: "fp-2",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      }),
    ],
    entries: [],
    fixedAssets: [],
  });
}
