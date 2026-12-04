import type { FiscalPeriod } from "@rubydogjp/openkk-driver";

import {
  FISCAL_PERIOD_CREATE_PATH,
  FISCAL_PERIOD_PICKER_PATH,
} from "../shell/shell-paths.js";

export const LEGACY_PURGED_FISCAL_PERIOD_PATH = "/steps";

export function showsLegacyPurgedFiscalPeriod(
  pathname: string,
  period: FiscalPeriod | null,
): boolean {
  if (period == null || period.archiveStatus !== "purged") return false;
  return (
    pathname !== FISCAL_PERIOD_PICKER_PATH &&
    pathname !== FISCAL_PERIOD_CREATE_PATH
  );
}

export function shouldRedirectLegacyPurgedFiscalPeriod(input: {
  isReady: boolean;
  hasSession: boolean;
  pathname: string;
  currentFiscalPeriod: FiscalPeriod | null;
}): boolean {
  if (!input.isReady) return false;
  if (!input.hasSession) return false;
  if (
    !showsLegacyPurgedFiscalPeriod(input.pathname, input.currentFiscalPeriod)
  ) {
    return false;
  }
  return input.pathname !== LEGACY_PURGED_FISCAL_PERIOD_PATH;
}
