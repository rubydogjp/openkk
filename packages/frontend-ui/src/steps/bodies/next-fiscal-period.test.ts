import { describe, expect, it } from "vitest";

import { backupFileHint } from "./next-fiscal-period.js";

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
