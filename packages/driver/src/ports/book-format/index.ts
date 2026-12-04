import type { FiscalPeriodPhase } from "../../domain/index.js";
import type {
  EntryApiRecord,
  FiscalPeriodApiRecord,
  FixedAssetApiRecord,
} from "../backend/index.js";

export type OpenkkBookFormatProblem = "not_a_book" | "newer_version";

export type OpenkkBookFilePeriod = {
  fiscalPeriod: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    phase: FiscalPeriodPhase;
    archiveStatus: string;
  } & Record<string, unknown>;
  entries: Array<Record<string, unknown>>;
  fixedAssets: Array<Record<string, unknown>>;
};

export type OpenkkBookFileContents = {
  fiscalPeriodId: string;
  ownerUserId: string;
  fiscalPeriod: FiscalPeriodApiRecord;
  entries: readonly EntryApiRecord[];
  fixedAssets: readonly FixedAssetApiRecord[];
};

export interface OpenkkBookFormatPort {
  write(contents: OpenkkBookFileContents): Promise<Uint8Array>;
  read(bytes: Uint8Array): Promise<OpenkkBookFilePeriod[]>;
  problemOf(error: unknown): OpenkkBookFormatProblem | null;
}
