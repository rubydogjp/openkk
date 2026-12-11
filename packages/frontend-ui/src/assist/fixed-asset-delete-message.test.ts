import { describe, expect, it } from "vitest";

import { fixedAssetDeleteMessage } from "./fixed-asset-edit-drawer.js";

describe("fixedAssetDeleteMessage", () => {
  it("points an asset from an earlier year to its sale or disposal, and warns only that it cannot be undone otherwise", () => {
    for (const status of ["active", "retired"] as const) {
      expect(
        fixedAssetDeleteMessage("2025-06-01", status, "2026-01-01", true),
      ).toBe(
        "前の年からの資産を売った・捨てたときは、削除せずに「売却・廃棄」で記録してください。",
      );
    }
    for (const status of ["sold", "disposed"] as const) {
      expect(
        fixedAssetDeleteMessage("2025-06-01", status, "2026-01-01", true),
      ).toBe("削除すると元に戻せません。");
    }
    expect(
      fixedAssetDeleteMessage("2026-01-01", "active", "2026-01-01", true),
    ).toBe("削除すると元に戻せません。");
  });

  it("does not point an asset outside the ledger to the sale or disposal it cannot record", () => {
    expect(
      fixedAssetDeleteMessage("2005-06-01", "active", "2026-01-01", false),
    ).toBe("削除すると元に戻せません。");
  });
});
