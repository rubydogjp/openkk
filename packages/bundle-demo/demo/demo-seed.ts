import {
  BUILT_IN_MASTER_SETS,
  DEFAULT_BOOK_ACCOUNTS,
  DEFAULT_BUSINESS_CATEGORIES,
  DEFAULT_TAX_CATEGORIES,
  LATEST_MASTER_SET,
  masterSetForStartDate,
  parseAmount,
  resolveBookAccountId,
  resolveCategoryId,
  type EntryApiRecord,
  type EntryLineApiRecord,
  type EntryRecord,
  type FixedAssetApiRecord,
  type OpenkkConfig,
} from "@rubydogjp/openkk-driver";
import type { DbSnapshot } from "@rubydogjp/openkk-db-shared/memory";

import {
  buildDemoEntries,
  demoFixedAssetItems,
  demoOpeningBalanceLines,
  type DemoFixedAsset,
} from "./demo-content";

const DEMO_SEED_TIMESTAMP = new Date(0).toISOString();
const DEMO_START_DATE = "2026-01-01";
const DEMO_MASTER_SET_ID =
  masterSetForStartDate(DEMO_START_DATE, BUILT_IN_MASTER_SETS)?.id ??
  LATEST_MASTER_SET.id;

export function buildOpenkkDemoSeed(config: OpenkkConfig): DbSnapshot {
  const fiscalPeriod = buildDemoSeedFiscalPeriod(config);
  return {
    fiscalPeriods: [fiscalPeriod],
    entries: buildDemoEntries().map((record) =>
      entryRecordToApiRecord(record, fiscalPeriod.id, fiscalPeriod.userId),
    ),
    fixedAssets: demoFixedAssetItems.map((item) =>
      fixedAssetItemToApiRecord(item, fiscalPeriod.id, fiscalPeriod.userId),
    ),
  };
}

function buildDemoSeedFiscalPeriod(
  config: OpenkkConfig,
): DbSnapshot["fiscalPeriods"][number] {
  return {
    id: "fp-2026",
    userId: config.embeddedUser.id,
    name: "デモ期間2026年分",
    startDate: DEMO_START_DATE,
    endDate: "2026-12-31",
    phase: "journalizing",
    archiveStatus: "active",
    openingBalancesCompleted: true,
    documentsReceivedCompleted: false,
    masterSetId: DEMO_MASTER_SET_ID,
    opening: {
      balanceLines: demoOpeningBalanceLines,
      journals: [],
    },
    createdAt: DEMO_SEED_TIMESTAMP,
    updatedAt: DEMO_SEED_TIMESTAMP,
    archivedAt: null,
  };
}

function entryRecordToApiRecord(
  record: EntryRecord,
  fiscalPeriodId: string,
  userId: string,
): EntryApiRecord {
  return {
    id: record.id,
    userId,
    fiscalPeriodId,
    date: record.date,
    description: record.description,
    localId: record.localId,
    businessRate: record.businessRate,
    lines: record.lines.map((line, index): EntryLineApiRecord => {
      const bookAccountId = resolveBookAccountId({
        explicitId: line.bookAccountId,
        accountName: line.accountName,
        accountType: line.accountType,
        accounts: DEFAULT_BOOK_ACCOUNTS,
      });
      if (bookAccountId == null) {
        throw new Error(`Unknown demo book account: ${line.accountName}`);
      }
      return {
        id: `${record.id}-line-${index}`,
        side: line.side,
        bookAccountId,
        amount: parseAmount(line.amount),
        partnerName: line.partnerName ?? "",
        taxCategoryId: resolveCategoryId(
          line.taxCategoryId,
          line.taxCategoryName ?? "",
          DEFAULT_TAX_CATEGORIES,
          "tax_out_of_scope",
        ),
        businessCategoryId: resolveCategoryId(
          line.businessCategoryId,
          line.businessCategoryName ?? "",
          DEFAULT_BUSINESS_CATEGORIES,
          "biz_none",
        ),
      };
    }),
    createdAt: DEMO_SEED_TIMESTAMP,
    updatedAt: DEMO_SEED_TIMESTAMP,
  };
}

function fixedAssetItemToApiRecord(
  item: DemoFixedAsset,
  fiscalPeriodId: string,
  userId: string,
): FixedAssetApiRecord {
  return {
    id: item.id,
    userId,
    fiscalPeriodId,
    name: item.name,
    acquisitionDate: item.acquisitionDate,
    acquisitionCost: item.acquisitionCost,
    acquisitionPaidFrom: null,
    usefulLife: item.usefulLife,
    depreciationMethod: "straight_line",
    depreciationRate: item.depreciationRate,
    openingBookValue: item.openingBookValue,
    businessRate: item.businessRate,
    status: item.status,
    disposalDate: item.disposalDate,
    disposalPrice: item.disposalPrice,
    disposalProceedsTo: item.status === "sold" ? "bank" : null,
    bookAccountId: item.bookAccountId,
    createdAt: DEMO_SEED_TIMESTAMP,
    updatedAt: DEMO_SEED_TIMESTAMP,
  };
}
