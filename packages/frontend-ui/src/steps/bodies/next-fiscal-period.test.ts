import { describe, expect, it } from "vitest";

import {
  backupFileHint,
  sourceRemovalConfirmation,
} from "./next-fiscal-period.js";

describe("backupFileHint", () => {
  it("names the backup file, and says it can be taken back in only where the books are kept as files", () => {
    const whereBooksAreFiles = backupFileHint("2026年分.openkk", true);
    const elsewhere = backupFileHint("2026年分.openkk", false);

    for (const hint of [whereBooksAreFiles, elsewhere]) {
      expect(hint).toContain("(2026年分.openkk)");
    }
    expect(whereBooksAreFiles).toContain("「開く」で開けます");
    expect(elsewhere).not.toContain("「開く」");
  });
});

describe("sourceRemovalConfirmation", () => {
  it("names the period that goes away, says it cannot be undone, and points to the backup only where there is one", () => {
    const withBackup = sourceRemovalConfirmation("2026年分", true);
    const withoutBackup = sourceRemovalConfirmation("2026年分", false);

    expect(withBackup.tone).toBe("danger");
    expect(withBackup.body[0]).toBe(
      "次の期間を作ると、「2026年分」は消えます。元に戻せません。",
    );
    expect(withBackup.body.join("")).toContain("「バックアップ」");
    expect(withoutBackup.body.join("")).not.toContain("「バックアップ」");
  });
});
