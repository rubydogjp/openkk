import {
  archiveClosingRecords,
  buildFiscalPeriodArchivePayload,
  type FiscalPeriodArchivePayload,
} from "../../domain/index.js";
import type {
  FiscalPeriodApiRecord,
  OpenkkBackendPort,
} from "../../ports/index.js";

export async function loadFiscalPeriodArchivePayload(
  backend: OpenkkBackendPort,
  fiscalPeriod: FiscalPeriodApiRecord,
  createdAt: Date,
): Promise<FiscalPeriodArchivePayload> {
  const [entries, fixedAssets] = await Promise.all([
    backend.entries.getAll(fiscalPeriod.id),
    backend.fixedAssets.getAll(fiscalPeriod.id),
  ]);
  return buildFiscalPeriodArchivePayload({
    createdAt: createdAt.toISOString(),
    fiscalPeriod: { ...fiscalPeriod, archiveStatus: "active" },
    entries: entries.map((entry) => ({ ...entry })),
    fixedAssets: fixedAssets.map((asset) => ({ ...asset })),
    closings: archiveClosingRecords(fiscalPeriod),
  });
}

export async function carryOverFromBackend(
  source: OpenkkBackendPort,
  sourcePeriod: FiscalPeriodApiRecord,
  target: OpenkkBackendPort,
  targetPeriodId: string,
  createdAt: Date,
  reversalEntryIds: string[] | null,
): Promise<FiscalPeriodApiRecord> {
  return target.fiscalPeriods.applyCarryoverFromArchive(targetPeriodId, {
    archive: await loadFiscalPeriodArchivePayload(
      source,
      sourcePeriod,
      createdAt,
    ),
    carryBalances: true,
    reversalEntryIds,
    carryFixedAssets: true,
  });
}

export async function copyFiscalPeriodToBackend(
  source: OpenkkBackendPort,
  period: FiscalPeriodApiRecord,
  target: OpenkkBackendPort,
  createdAt: Date,
): Promise<FiscalPeriodApiRecord> {
  return target.fiscalPeriods.importArchived(
    await loadFiscalPeriodArchivePayload(source, period, createdAt),
  );
}
