import { describe, expect, it } from "vitest";
import {
  BACKUP_LARGER_THAN_A_BOOK_MESSAGE,
  MAX_BOOK_FILE_BYTES,
} from "@rubydogjp/openkk-driver";

import { writeCopiedBook, type CliCommandContext } from "./command-context.js";

function contextWithFilesOf(sizeOfTheCopy: number) {
  const present = new Set<string>();
  const removed: string[] = [];
  const files: CliCommandContext["files"] = {
    resolve: (target) => target,
    exists: (filePath) => present.has(filePath),
    isFolder: () => false,
    size: () => sizeOfTheCopy,
    readBytes: () => new Uint8Array(),
    writeText: () => {},
    claimNewFile: (filePath) => {
      present.add(filePath);
    },
    rename: (fromPath, toPath) => {
      present.delete(fromPath);
      present.add(toPath);
    },
    removeBook: (filePath) => {
      present.delete(filePath);
      removed.push(filePath);
    },
    removeIfInterrupted: () => () => {},
  };
  return {
    context: { files } as unknown as CliCommandContext,
    present,
    removed,
  };
}

describe("writeCopiedBook", () => {
  it("keeps a copied period no larger than a book can be taken in", async () => {
    const { context, present } = contextWithFilesOf(MAX_BOOK_FILE_BYTES);

    await writeCopiedBook(context, "2026年分.openkk", async () => {});

    expect([...present]).toEqual(["2026年分.openkk"]);
  });

  it("refuses a copy larger than a book can be taken in and leaves no file behind", async () => {
    const { context, present } = contextWithFilesOf(MAX_BOOK_FILE_BYTES + 1);

    await expect(
      writeCopiedBook(context, "2026年分.openkk", async () => {}),
    ).rejects.toMatchObject({
      messageForUser: BACKUP_LARGER_THAN_A_BOOK_MESSAGE,
    });
    expect([...present]).toEqual([]);
  });
});
