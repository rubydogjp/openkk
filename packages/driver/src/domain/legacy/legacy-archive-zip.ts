import { AppError } from "../shared/app-error.js";
import { readStoredZip, StoredZipError } from "../archive/stored-zip.js";
import {
  FISCAL_PERIOD_ARCHIVE_FORMAT,
  FISCAL_PERIOD_ARCHIVE_VERSION,
  type FiscalPeriodArchivePayload,
} from "../archive/fiscal-period-archive.js";
import { OPENKK_BOOK_FILE_EXTENSION } from "../book-files/book-file-names.js";
import {
  MAX_FISCAL_PERIOD_ARCHIVE_BYTES,
  MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES,
} from "../archive/fiscal-period-archive-limits.js";

export const MAX_LEGACY_ARCHIVE_ZIP_FILES = 32;

export function invalidLegacyArchiveContentError(
  messageForDeveloper: string,
): AppError {
  return new AppError({
    messageForDeveloper,
    messageForUser: "圧縮済みファイルの内容を確認できませんでした",
    originalMessage: null,
    statusCode: null,
    code: null,
  });
}

const textDecoder = new TextDecoder("utf-8", { fatal: true });

const ZIP_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0x50, 0x4b, 0x05, 0x06],
];

export function looksLikeLegacyArchiveZip(head: Uint8Array): boolean {
  return ZIP_SIGNATURES.some((signature) =>
    signature.every((byte, index) => head[index] === byte),
  );
}

function readLegacyStoredZip(bytes: Uint8Array): Map<string, Uint8Array> {
  assertLegacyArchiveZipByteLength(bytes.length);
  try {
    return readStoredZip(bytes, {
      maxFiles: MAX_LEGACY_ARCHIVE_ZIP_FILES,
      maxFileBytes: MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES,
    });
  } catch (error) {
    if (!(error instanceof StoredZipError)) throw error;
    if (error.problem === "corrupted") {
      throw corruptedArchiveFileError(error.message);
    }
    if (error.problem === "unsupported") {
      throw unsupportedArchiveFileError(error.message);
    }
    throw invalidLegacyArchiveContentError(error.message);
  }
}

export function assertLegacyArchiveZipByteLength(byteLength: number): void {
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0 ||
    byteLength > MAX_FISCAL_PERIOD_ARCHIVE_BYTES
  ) {
    throw invalidLegacyArchiveContentError(
      "archive zip exceeds the size limit",
    );
  }
}

function corruptedArchiveFileError(messageForDeveloper: string): AppError {
  return new AppError({
    messageForDeveloper,
    messageForUser:
      "圧縮済みファイルが破損している可能性があります。別のファイルを選択してください。",
    originalMessage: null,
    statusCode: null,
    code: null,
  });
}

function unsupportedArchiveFileError(messageForDeveloper: string): AppError {
  return new AppError({
    messageForDeveloper,
    messageForUser:
      "対応していない形式のファイルです。オープン会計で作成した圧縮済みファイルを選択してください。",
    originalMessage: null,
    statusCode: null,
    code: null,
  });
}

const ARCHIVE_MANIFEST_FILE_NAME = "manifest.json";

export function readLegacyArchiveZip(
  bytes: Uint8Array,
): FiscalPeriodArchivePayload {
  const files = readLegacyStoredZip(bytes);
  if (
    !files.has(ARCHIVE_MANIFEST_FILE_NAME) &&
    [...files.keys()].some((name) => name.endsWith(OPENKK_BOOK_FILE_EXTENSION))
  ) {
    throw new AppError({
      messageForDeveloper: "archive: the zip holds book files, not an archive",
      messageForUser:
        "この zip は帳簿をまとめて保存したファイルです。展開して、中の .openkk のファイルを 1 つずつ開いてください。",
      originalMessage: null,
      statusCode: null,
      code: null,
    });
  }
  const payload: FiscalPeriodArchivePayload = {
    manifest: readJsonFile(files, ARCHIVE_MANIFEST_FILE_NAME),
    fiscalPeriod: readJsonFile(files, "fiscal-period.json"),
    entries: readJsonFile(files, "entries.json"),
    fixedAssets: readJsonFile(files, "fixed-assets.json"),
    closings: readJsonFile(files, "closings.json"),
  };
  assertFiscalPeriodArchivePayload(payload);
  return payload;
}

function readJsonFile<T>(files: Map<string, Uint8Array>, name: string): T {
  const bytes = files.get(name);
  if (bytes == null) {
    throw invalidLegacyArchiveContentError(`archive file missing: ${name}`);
  }
  try {
    return JSON.parse(textDecoder.decode(bytes)) as T;
  } catch (error) {
    throw new AppError({
      messageForDeveloper: `archive json parse failed: ${name}`,
      messageForUser:
        "圧縮済みファイル内のデータ形式を確認できませんでした。別のファイルを選択してください。",
      originalMessage: error instanceof Error ? error.message : String(error),
      statusCode: null,
      code: null,
    });
  }
}

export function assertFiscalPeriodArchivePayload(
  payload: FiscalPeriodArchivePayload,
): void {
  if (payload.manifest?.format !== FISCAL_PERIOD_ARCHIVE_FORMAT) {
    throw invalidLegacyArchiveContentError(
      "archive manifest format is invalid",
    );
  }
  if (
    payload.manifest.version !== 1 &&
    payload.manifest.version !== FISCAL_PERIOD_ARCHIVE_VERSION
  ) {
    throw invalidLegacyArchiveContentError(
      "archive manifest version is not supported",
    );
  }
  if (typeof payload.manifest.fiscalPeriodId !== "string") {
    throw invalidLegacyArchiveContentError(
      "archive manifest fiscalPeriodId is invalid",
    );
  }
  if (
    typeof payload.fiscalPeriod?.id === "string" &&
    payload.fiscalPeriod.id !== payload.manifest.fiscalPeriodId
  ) {
    throw invalidLegacyArchiveContentError(
      "archive fiscalPeriod id does not match manifest",
    );
  }
  if (!Array.isArray(payload.entries)) {
    throw invalidLegacyArchiveContentError("archive entries must be an array");
  }
  if (!Array.isArray(payload.fixedAssets)) {
    throw invalidLegacyArchiveContentError(
      "archive fixedAssets must be an array",
    );
  }
  if (!Array.isArray(payload.closings)) {
    throw invalidLegacyArchiveContentError("archive closings must be an array");
  }
}
