import type { FiscalPeriodPhase } from "../shared/models.js";

export const FISCAL_PERIOD_ARCHIVE_FORMAT = "openkk.fiscal-period-archive";
export const FISCAL_PERIOD_ARCHIVE_VERSION = 2;

export type FiscalPeriodArchiveVersion = 1 | 2;

export type FiscalPeriodArchiveManifest = {
  format: typeof FISCAL_PERIOD_ARCHIVE_FORMAT;
  version: FiscalPeriodArchiveVersion;
  createdAt: string;
  fiscalPeriodId: string;
  name: string;
  startDate: string;
  endDate: string;
};

export type FiscalPeriodArchivePayload = {
  manifest: FiscalPeriodArchiveManifest;
  fiscalPeriod: Record<string, unknown>;
  entries: Array<Record<string, unknown>>;
  fixedAssets: Array<Record<string, unknown>>;
  closings: Array<Record<string, unknown>>;
};

export function buildFiscalPeriodArchivePayload(input: {
  createdAt: string;
  fiscalPeriod: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
  } & Record<string, unknown>;
  entries: Array<Record<string, unknown>>;
  fixedAssets: Array<Record<string, unknown>>;
  closings: Array<Record<string, unknown>>;
}): FiscalPeriodArchivePayload {
  return {
    manifest: {
      format: FISCAL_PERIOD_ARCHIVE_FORMAT,
      version: FISCAL_PERIOD_ARCHIVE_VERSION,
      createdAt: input.createdAt,
      fiscalPeriodId: input.fiscalPeriod.id,
      name: input.fiscalPeriod.name,
      startDate: input.fiscalPeriod.startDate,
      endDate: input.fiscalPeriod.endDate,
    },
    fiscalPeriod: { ...input.fiscalPeriod },
    entries: input.entries.map((entry) => ({ ...entry })),
    fixedAssets: input.fixedAssets.map((asset) => ({ ...asset })),
    closings: input.closings.map((closing) => ({ ...closing })),
  };
}

export function archiveClosingRecords(fiscalPeriod: {
  id: string;
  endDate: string;
  phase: FiscalPeriodPhase;
}): Array<Record<string, unknown>> {
  const record = (kind: "pre_closing" | "closing") => ({
    fiscalPeriodId: fiscalPeriod.id,
    year: Number(fiscalPeriod.endDate.slice(0, 4)),
    kind,
  });
  if (fiscalPeriod.phase === "post_closing") {
    return [record("pre_closing"), record("closing")];
  }
  return fiscalPeriod.phase === "pre_closing" ? [record("pre_closing")] : [];
}
