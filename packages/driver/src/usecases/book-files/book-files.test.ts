import { describe, expect, it } from "vitest";

import {
  UNREADABLE_BOOK_LABELS,
  unreadableBookFileName,
} from "./book-files.js";

describe("unreadableBookFileName", () => {
  it("names the file of a broken book and of an older copy with the word the list marks them with, and keeps the name of a book of a newer version", () => {
    expect([
      unreadableBookFileName("2026年分", "broken"),
      unreadableBookFileName("2026年分", "olderCopy"),
      unreadableBookFileName("2026年分", "incompatible"),
    ]).toEqual([
      `2026年分-${UNREADABLE_BOOK_LABELS.broken}`,
      `2026年分-${UNREADABLE_BOOK_LABELS.olderCopy}`,
      "2026年分",
    ]);
    expect(UNREADABLE_BOOK_LABELS).toEqual({
      broken: "破損",
      incompatible: "非互換",
      olderCopy: "古いコピー",
    });
  });
});
