import {
  browserPlatformAdapter,
  OPENKK_BOOK_MIME_TYPE,
} from "@rubydogjp/openkk-browser-adapter";
import { readLegacyDatabaseToSave } from "@rubydogjp/openkk-browser-adapter/books";

export const LEGACY_DATABASE_FILE_NAME = "前の版のデータ.openkk";
export const SAVE_LEGACY_DATABASE_FILE_LABEL = "前の版のデータをファイルに保存";

export async function saveLegacyDatabaseFile(
  onWaitingForAnotherTab: () => void,
): Promise<boolean> {
  const bytes = await readLegacyDatabaseToSave(onWaitingForAnotherTab);
  if (bytes == null) return false;
  browserPlatformAdapter.files.save(
    bytes,
    LEGACY_DATABASE_FILE_NAME,
    OPENKK_BOOK_MIME_TYPE,
  );
  return true;
}
