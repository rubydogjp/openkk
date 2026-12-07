import { describe, expect, it } from "vitest";

import { createBookSaveRecords } from "./save-records.js";

function storageHolding(values: Record<string, string>) {
  const held = new Map(Object.entries(values));
  return {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => {
      held.set(key, value);
    },
    removeItem: (key: string) => {
      held.delete(key);
    },
  };
}

describe("book save records", () => {
  it("reads a record written before it said whether the backup was a download as one, since the app cannot tell", () => {
    const records = createBookSaveRecords(
      storageHolding({
        "openkk.book-save:fp-old": JSON.stringify({
          savedAt: 1,
          lastChangedAt: 2,
        }),
        "openkk.book-save:fp-picked": JSON.stringify({
          savedAt: 1,
          lastChangedAt: 2,
          byDownload: false,
        }),
      }),
    );

    expect(records.read("fp-old")).toEqual({
      savedAt: 1,
      lastChangedAt: 2,
      byDownload: true,
    });
    expect(records.read("fp-picked")?.byDownload).toBe(false);
  });
});
