export const OPENKK_BOOK_FILE_EXTENSION = ".openkk";
export const PORTABLE_BOOK_OWNER_USER_ID = "openkk-original-user";
export const MAX_BOOK_FILE_BYTES = 64 * 1024 * 1024;

const UNSAFE_FILE_NAME_CHARACTERS = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;
const MAX_FILE_NAME_STEM_LENGTH = 80;
const MAX_FILE_NAME_STEM_BYTES = 200;
const UTF8 = new TextEncoder();
const EMPTY_BOOK_FILE_NAME_STEM = "帳簿";
const EMPTY_PERIOD_FILE_NAME_STEM = "会計期間";

function trimFileNameStem(value: string): string {
  return value
    .trim()
    .replace(/^\.+/, "")
    .replace(/[. ]+$/, "");
}

export function fileNameStem(name: string, fallback: string): string {
  const safe = trimFileNameStem(name.replace(UNSAFE_FILE_NAME_CHARACTERS, "_"));
  const kept: string[] = [];
  let bytes = 0;
  for (const character of Array.from(safe).slice(
    0,
    MAX_FILE_NAME_STEM_LENGTH,
  )) {
    bytes += UTF8.encode(character).length;
    if (bytes > MAX_FILE_NAME_STEM_BYTES) break;
    kept.push(character);
  }
  const limited = trimFileNameStem(kept.join(""));
  return limited === "" ? fallback : limited;
}

export function buildFiscalPeriodJournalFilename(
  input: { name: string },
  extension: "csv" | "json",
): string {
  return `${fileNameStem(input.name, EMPTY_PERIOD_FILE_NAME_STEM)}_仕訳.${extension}`;
}

export function buildFiscalPeriodBookFilename(input: { name: string }): string {
  return `${fileNameStem(input.name, EMPTY_BOOK_FILE_NAME_STEM)}${OPENKK_BOOK_FILE_EXTENSION}`;
}
