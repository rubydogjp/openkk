import { describe, expect, it } from "vitest";

import { readStoredZip, writeStoredZip } from "./stored-zip.js";

const MORE_FILES_THAN_AN_ARCHIVE_HOLDS = 33;

describe("readStoredZip", () => {
  it("reads the zip of books saved from the failed start without the limits of an archive", () => {
    const books = Array.from(
      { length: MORE_FILES_THAN_AN_ARCHIVE_HOLDS },
      (_, index) => ({
        name: `${index}.openkk`,
        bytes: new Uint8Array([index]),
      }),
    );

    expect([...readStoredZip(writeStoredZip(books), null).keys()]).toEqual(
      books.map(({ name }) => name),
    );
  });
});
