export const storedText = "保存済みの長い名称😀".repeat(50);

const PERIOD_FIELDS_ADDED_AFTER_26_3_1 = ["masterSetId"];
const ARCHIVE_STATUS_26_3_1_WROTE = "archived";
const FIXED_ASSET_FIELDS_ADDED_AFTER_26_3_1 = [
  "depreciationRate",
  "openingBookValue",
  "disposalProceedsTo",
];

function withoutFields(
  record: object,
  fields: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => !fields.includes(key)),
  );
}

function asWrittenBy26_3_1<
  Payload extends { fiscalPeriod: object; fixedAssets: readonly object[] },
>(payload: Payload): Payload {
  return {
    ...payload,
    fiscalPeriod: {
      ...withoutFields(payload.fiscalPeriod, PERIOD_FIELDS_ADDED_AFTER_26_3_1),
      archiveStatus: ARCHIVE_STATUS_26_3_1_WROTE,
    },
    fixedAssets: payload.fixedAssets.map((asset) =>
      withoutFields(asset, FIXED_ASSET_FIELDS_ADDED_AFTER_26_3_1),
    ),
  } as unknown as Payload;
}

export async function archivedPeriodZip(): Promise<Uint8Array> {
  const { archiveClosingRecords, buildFiscalPeriodArchivePayload } =
    await import("@rubydogjp/openkk-driver");
  const { createLegacyArchiveZip } =
    await import("../packages/driver/test-support/legacy/legacy-archive-zip.js");
  const { createMemoryDb } = await import("@rubydogjp/openkk-db-shared/memory");
  const { buildExpectedClosingEntries } =
    await import("@rubydogjp/openkk-engine");
  const { createOpenkkBackendApi } =
    await import("@rubydogjp/openkk-backend-api");
  const db = (await createMemoryDb(null)).db;
  const backendApi = createOpenkkBackendApi(db, { userId: "source-user" });
  let period = await backendApi.fiscalPeriods.create({
    name: "2026年",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  await backendApi.fiscalPeriods.start(period.id);
  await backendApi.fiscalPeriods.patch(period.id, {
    openingBalancesCompleted: true,
  });
  await db.entries.create(period.userId, period.id, {
    date: period.endDate,
    description: storedText,
    localId: null,
    businessRate: 1,
    lines: [
      { side: "debit", bookAccountId: "acct_supplies" },
      { side: "credit", bookAccountId: "acct_accrued_expense" },
    ].map((line) => ({
      side: line.side as "debit" | "credit",
      bookAccountId: line.bookAccountId,
      amount: 1000,
      partnerName: storedText,
      taxCategoryId: storedText,
      businessCategoryId: storedText,
    })),
  });
  await db.fixedAssets.create(period.userId, period.id, {
    name: storedText,
    acquisitionDate: period.startDate,
    acquisitionCost: 120000,
    acquisitionPaidFrom: null,
    usefulLife: 4,
    depreciationMethod: "straight_line",
    depreciationRate: 0.25,
    openingBookValue: null,
    businessRate: 1,
    bookAccountId: "acct_equipment",
  });
  const fixedAssets = await backendApi.fixedAssets.getAll(period.id);
  await backendApi.preClosings.run(period.id);
  await backendApi.closings.run(
    period.id,
    buildExpectedClosingEntries({
      periodStartDate: period.startDate,
      periodEndDate: period.endDate,
      entries: await backendApi.entries.getAll(period.id),
      fixedAssets,
      openingJournals: [],
      bookAccounts: await backendApi.masterData.getBookAccounts(),
    }),
  );
  period = await backendApi.fiscalPeriods.patch(period.id, {
    documentsReceivedCompleted: true,
  });
  return createLegacyArchiveZip(
    asWrittenBy26_3_1(
      buildFiscalPeriodArchivePayload({
        createdAt: "2027-01-01T00:00:00.000Z",
        fiscalPeriod: period,
        entries: await backendApi.entries.getAll(period.id),
        fixedAssets,
        closings: archiveClosingRecords(period),
      }),
    ),
  );
}

export async function closedPeriodZipWithOpeningUnderRowNames(options: {
  entriesUseTheRowNamedAccount: boolean;
}): Promise<Uint8Array> {
  const { archiveClosingRecords, buildFiscalPeriodArchivePayload } =
    await import("@rubydogjp/openkk-driver");
  const { createLegacyArchiveZip } =
    await import("../packages/driver/test-support/legacy/legacy-archive-zip.js");
  const { createMemoryDb } = await import("@rubydogjp/openkk-db-shared/memory");
  const { buildExpectedClosingEntries } =
    await import("@rubydogjp/openkk-engine");
  const { createOpenkkBackendApi } =
    await import("@rubydogjp/openkk-backend-api");
  const db = (await createMemoryDb(null)).db;
  const backendApi = createOpenkkBackendApi(db, { userId: "source-user" });
  let period = await backendApi.fiscalPeriods.create({
    name: "2025年分",
    startDate: "2025-01-01",
    endDate: "2025-12-31",
  });
  await backendApi.fiscalPeriods.start(period.id);
  await backendApi.fiscalPeriods.patch(period.id, {
    openingBalancesCompleted: true,
    openingBalanceLines: options.entriesUseTheRowNamedAccount
      ? [
          { id: "a:普通預金", accountId: "a:普通預金", amount: 300_000 },
          {
            id: "a:その他の預金",
            accountId: "a:その他の預金",
            amount: 200_000,
          },
          { id: "l:元入金", accountId: "l:元入金", amount: 500_000 },
        ]
      : [
          {
            id: "a:その他の預金",
            accountId: "a:その他の預金",
            amount: 500_000,
          },
          { id: "a:棚卸資産", accountId: "a:棚卸資産", amount: 80_000 },
          { id: "l:元入金", accountId: "l:元入金", amount: 580_000 },
        ],
  });
  const pairs = options.entriesUseTheRowNamedAccount
    ? [
        ["acct_communication", "acct_other_deposit", 30_000],
        ["acct_cash", "acct_asset_貯蓄預金", 50_000],
      ]
    : [["acct_communication", "acct_bank", 100_000]];
  for (const [debit, credit, amount] of pairs as [string, string, number][]) {
    await db.entries.create(period.userId, period.id, {
      date: "2025-06-30",
      description: "2025 年の仕訳",
      localId: null,
      businessRate: 1,
      lines: [
        { side: "debit" as const, bookAccountId: debit },
        { side: "credit" as const, bookAccountId: credit },
      ].map((line) => ({
        ...line,
        amount,
        partnerName: "",
        taxCategoryId: "tax_10",
        businessCategoryId: "",
      })),
    });
  }
  await backendApi.preClosings.run(period.id);
  await backendApi.closings.run(
    period.id,
    buildExpectedClosingEntries({
      periodStartDate: period.startDate,
      periodEndDate: period.endDate,
      entries: await backendApi.entries.getAll(period.id),
      fixedAssets: [],
      openingJournals: [],
      bookAccounts: await backendApi.masterData.getBookAccounts(),
    }),
  );
  period = await backendApi.fiscalPeriods.patch(period.id, {
    documentsReceivedCompleted: true,
  });
  return createLegacyArchiveZip(
    asWrittenBy26_3_1(
      buildFiscalPeriodArchivePayload({
        createdAt: "2026-01-05T00:00:00.000Z",
        fiscalPeriod: period,
        entries: await backendApi.entries.getAll(period.id),
        fixedAssets: [],
        closings: archiveClosingRecords(period),
      }),
    ),
  );
}
