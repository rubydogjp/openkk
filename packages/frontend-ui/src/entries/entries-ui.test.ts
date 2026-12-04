import { describe, expect, it } from "vitest";

import { readOnlyEntryValue } from "./entries-ui.js";

describe("readOnlyEntryValue", () => {
  it("shows amounts with separators as the rest of the app does, and leaves the other values and an empty amount as they are", () => {
    expect(readOnlyEntryValue("debitAmount", "78750")).toBe("78,750");
    expect(readOnlyEntryValue("creditAmount", "1200000")).toBe("1,200,000");
    expect(readOnlyEntryValue("creditAmount", "")).toBe("");
    expect(readOnlyEntryValue("entryNumber", "10000")).toBe("10000");
    expect(readOnlyEntryValue("businessRate", "100")).toBe("100");
  });
});
