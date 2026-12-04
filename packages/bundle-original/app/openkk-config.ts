import {
  createSystemClock,
  DEFAULT_EDITING_POLICY,
  DEFAULT_FISCAL_PERIOD_POLICY,
  PORTABLE_BOOK_OWNER_USER_ID,
  type OpenkkConfig,
} from "@rubydogjp/openkk-driver";

const BUNDLE = "original";

export const openkkConfig: OpenkkConfig = {
  clock: createSystemClock(),
  bundleLabel: "無印版",
  authMode: "embedded",
  embeddedUser: {
    kind: "embedded",
    id: PORTABLE_BOOK_OWNER_USER_ID,
    displayName: "この端末のデータ",
  },
  initialFiscalPeriodId: null,
  sessionStorageKey: `openkk.${BUNDLE}.session.user_id`,
  fiscalPeriodStorageKey: `openkk.${BUNDLE}.fiscal_period_id`,
  fiscalPeriodPolicy: DEFAULT_FISCAL_PERIOD_POLICY,
  editingPolicy: DEFAULT_EDITING_POLICY,
  debugRoutesEnabled: false,
  myPagePath: null,
};
