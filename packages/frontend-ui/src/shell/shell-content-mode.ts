import type { FiscalPeriod } from "@rubydogjp/openkk-driver";

import { showsLegacyPurgedFiscalPeriod } from "../legacy/legacy-purged-fiscal-period-route.js";
import {
  FISCAL_PERIOD_CREATE_PATH,
  FISCAL_PERIOD_PICKER_PATH,
} from "./shell-paths.js";

export type ShellContentMode =
  "loading" | "sign-in" | "fiscal-periods" | "legacy-purged" | "normal";

export function resolveShellContentMode(input: {
  isReady: boolean;
  hasSession: boolean;
  pathname: string;
  currentFiscalPeriodId: string | null;
  currentFiscalPeriod: FiscalPeriod | null;
}): ShellContentMode {
  if (!input.isReady) return "loading";
  if (!input.hasSession) return "sign-in";
  if (input.pathname === FISCAL_PERIOD_PICKER_PATH) return "fiscal-periods";
  if (
    input.currentFiscalPeriodId == null &&
    input.pathname !== FISCAL_PERIOD_CREATE_PATH
  ) {
    return "fiscal-periods";
  }
  if (
    showsLegacyPurgedFiscalPeriod(input.pathname, input.currentFiscalPeriod)
  ) {
    return "legacy-purged";
  }
  return "normal";
}

export function shouldRedirectMissingFiscalPeriod(input: {
  isReady: boolean;
  hasSession: boolean;
  pathname: string;
  currentFiscalPeriodId: string | null;
}): boolean {
  if (!input.isReady) return false;
  if (!input.hasSession) return false;
  if (input.currentFiscalPeriodId != null) return false;
  return (
    input.pathname !== FISCAL_PERIOD_PICKER_PATH &&
    input.pathname !== FISCAL_PERIOD_CREATE_PATH
  );
}
