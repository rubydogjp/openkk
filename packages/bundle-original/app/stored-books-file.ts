import { readStoredBookSummary } from "@rubydogjp/openkk-db-shared/memory";
import type { BookStore } from "@rubydogjp/openkk-db-shared/memory";
import type { OpenkkBootRescueResult } from "@rubydogjp/openkk-frontend-ui";
import {
  buildFiscalPeriodBookFilename,
  unreadableBookFileName,
  writeStoredZip,
  type StoredZipFile,
} from "@rubydogjp/openkk-driver";

export const SAVE_STORED_BOOKS_FILE_LABEL =
  "保存されている帳簿をファイルに保存";
export const STORED_BOOKS_FILE_NAME = "帳簿.zip";
export const ZIP_MIME_TYPE = "application/zip";

type StoredBookInTheZip = {
  storedName: string;
  bytes: Uint8Array;
  fiscalPeriodId: string | null;
  fiscalPeriodName: string | null;
  lastChangedAt: number | null;
};

async function storedBookInTheZip(
  storedName: string,
  bytes: Uint8Array,
): Promise<StoredBookInTheZip> {
  const { fiscalPeriods, lastChangedAt } = await readStoredBookSummary(bytes);
  const [period] = fiscalPeriods;
  return {
    storedName,
    bytes,
    fiscalPeriodId: period?.id ?? null,
    fiscalPeriodName: period?.label.name ?? null,
    lastChangedAt,
  };
}

function byNewestChange(
  left: StoredBookInTheZip,
  right: StoredBookInTheZip,
): number {
  const leftStamp = left.lastChangedAt ?? Number.NEGATIVE_INFINITY;
  const rightStamp = right.lastChangedAt ?? Number.NEGATIVE_INFINITY;
  if (leftStamp !== rightStamp) return rightStamp > leftStamp ? 1 : -1;
  if (left.storedName === right.storedName) return 0;
  return left.storedName < right.storedName ? -1 : 1;
}

function namesInsideTheZip(
  books: readonly StoredBookInTheZip[],
): Map<StoredBookInTheZip, string> {
  const namedPeriodIds = new Set<string>();
  const names = new Map<StoredBookInTheZip, string>();
  for (const book of [...books].sort(byNewestChange)) {
    if (book.fiscalPeriodName == null) {
      names.set(book, book.storedName);
      continue;
    }
    const isOlderCopy =
      book.fiscalPeriodId != null && namedPeriodIds.has(book.fiscalPeriodId);
    if (book.fiscalPeriodId != null) namedPeriodIds.add(book.fiscalPeriodId);
    names.set(
      book,
      buildFiscalPeriodBookFilename({
        name: isOlderCopy
          ? unreadableBookFileName(book.fiscalPeriodName, "olderCopy")
          : book.fiscalPeriodName,
      }),
    );
  }
  return names;
}

function withoutRepeatedNames(
  files: readonly StoredZipFile[],
): StoredZipFile[] {
  const used = new Set<string>();
  return files.map((file) => {
    let name = file.name;
    for (let copy = 2; used.has(name); copy += 1) {
      name = file.name.replace(
        /(\.[^.]*)?$/,
        (extension) => ` (${copy})${extension}`,
      );
    }
    used.add(name);
    return { ...file, name };
  });
}

export async function storedBooksZip(
  store: BookStore,
): Promise<{ bytes: Uint8Array | null; unreadableCount: number }> {
  const books: StoredBookInTheZip[] = [];
  let unreadableCount = 0;
  for (const storedName of await store.list()) {
    let bytes: Uint8Array | null;
    try {
      bytes = await store.read(storedName);
    } catch (error) {
      console.error(`[openkk] book ${storedName} could not be read:`, error);
      bytes = null;
    }
    if (bytes == null) {
      unreadableCount += 1;
      continue;
    }
    books.push(await storedBookInTheZip(storedName, bytes));
  }
  if (books.length === 0) return { bytes: null, unreadableCount };
  const names = namesInsideTheZip(books);
  const files: StoredZipFile[] = books.map((book) => ({
    name: names.get(book) ?? book.storedName,
    bytes: book.bytes,
  }));
  return {
    bytes: writeStoredZip(withoutRepeatedNames(files)),
    unreadableCount,
  };
}

export async function saveStoredBooksFile(
  store: BookStore,
  save: (bytes: Uint8Array, fileName: string, mimeType: string) => void,
): Promise<OpenkkBootRescueResult> {
  const zip = await storedBooksZip(store);
  if (zip.bytes == null) {
    if (zip.unreadableCount > 0) {
      throw new Error("no stored book could be read");
    }
    return { saved: false, unreadableCount: 0 };
  }
  save(zip.bytes, STORED_BOOKS_FILE_NAME, ZIP_MIME_TYPE);
  return { saved: true, unreadableCount: zip.unreadableCount };
}
