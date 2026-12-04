import { describe, expect, it } from "vitest";

import {
  buildFiscalPeriodBookFilename,
  buildFiscalPeriodJournalFilename,
} from "./book-file-names.js";

describe("book file names", () => {
  it("names a single-period book file after the period", () => {
    expect(buildFiscalPeriodBookFilename({ name: '2026 年分 / "main"' })).toBe(
      "2026 年分 _ _main_.openkk",
    );
    expect(buildFiscalPeriodBookFilename({ name: "  " })).toBe("帳簿.openkk");
    expect(
      buildFiscalPeriodBookFilename({ name: `..年分\u0007\u001b[2J. ` }),
    ).toBe("年分__[2J.openkk");
    expect(
      buildFiscalPeriodBookFilename({ name: `${"a".repeat(79)} .tail` }),
    ).toBe(`${"a".repeat(79)}.openkk`);
    expect(buildFiscalPeriodJournalFilename({ name: "" }, "csv")).toBe(
      "会計期間_仕訳.csv",
    );
  });

  it("keeps a long Japanese name short enough in bytes for a file system that allows 255, with the working name and the journal added", () => {
    const name = buildFiscalPeriodBookFilename({ name: "長".repeat(100) });
    const longestName = `${name}.unfinished-journal`;

    expect(name).toBe(`${"長".repeat(66)}.openkk`);
    expect(new TextEncoder().encode(longestName).length).toBeLessThanOrEqual(
      255,
    );
  });
});
