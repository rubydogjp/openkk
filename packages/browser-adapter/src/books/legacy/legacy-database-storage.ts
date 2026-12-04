import { isNotFoundError } from "../file-system-errors.js";
import {
  exportLegacyDbBytes,
  hasLegacyDbStorage,
  readLegacyDbFileAsStored,
} from "./legacy-db.js";

const LEGACY_DATABASE_LOCATION = {
  vfsName: "openkk",
  dbFileName: "openkk.sqlite3",
};
const LEGACY_BOOK_MOVED_MARKER_NAME = "openkk-legacy-book-moved";

export function hasLegacyDatabaseStorage(): Promise<boolean> {
  return hasLegacyDbStorage(LEGACY_DATABASE_LOCATION.vfsName);
}

export function exportLegacyDatabase(
  onWaitingForAnotherTab: () => void,
): Promise<Uint8Array | null> {
  return exportLegacyDbBytes({
    ...LEGACY_DATABASE_LOCATION,
    onWaitingForAnotherTab,
  });
}

export function readLegacyDatabaseToSave(
  onWaitingForAnotherTab: () => void,
): Promise<Uint8Array | null> {
  return exportLegacyDatabase(onWaitingForAnotherTab).catch(
    (error: unknown) => {
      console.error(
        "[openkk] the previous version's database could not be read through SQLite, so its stored file is saved as it is:",
        error,
      );
      return readLegacyDbFileAsStored(LEGACY_DATABASE_LOCATION);
    },
  );
}

type MarkerDirectory = {
  getFileHandle(name: string, options: { create: boolean }): Promise<unknown>;
};

async function storageRoot(): Promise<MarkerDirectory> {
  return (await navigator.storage.getDirectory()) as unknown as MarkerDirectory;
}

export type LegacyBookMovedMarker = {
  isMoved(): Promise<boolean>;
  markMoved(): Promise<void>;
};

export const legacyBookMovedMarker: LegacyBookMovedMarker = {
  async isMoved() {
    try {
      await (
        await storageRoot()
      ).getFileHandle(LEGACY_BOOK_MOVED_MARKER_NAME, { create: false });
      return true;
    } catch (error) {
      if (isNotFoundError(error)) return false;
      throw error;
    }
  },
  async markMoved() {
    await (
      await storageRoot()
    ).getFileHandle(LEGACY_BOOK_MOVED_MARKER_NAME, { create: true });
  },
};
