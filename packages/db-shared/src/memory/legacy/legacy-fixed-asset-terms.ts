import type { Database } from "@sqlite.org/sqlite-wasm";

const LEGACY_FIXED_ASSETS_WITHOUT_TERMS_QUERY =
  "SELECT COUNT(*) FROM fixed_assets WHERE fiscal_period_id = ? AND json_extract(data, '$.depreciationRate') IS NULL";

export function holdsLegacyFixedAssetsWithoutTerms(
  database: Database,
  fiscalPeriodId: string,
): boolean {
  return (
    Number(
      database.selectValue(LEGACY_FIXED_ASSETS_WITHOUT_TERMS_QUERY, [
        fiscalPeriodId,
      ]),
    ) > 0
  );
}
