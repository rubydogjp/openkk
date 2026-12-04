import {
  writeStoredZip,
  type StoredZipFile,
} from "../../src/domain/archive/stored-zip.js";
import type { FiscalPeriodArchivePayload } from "../../src/domain/archive/fiscal-period-archive.js";
import { MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES } from "../../src/domain/archive/fiscal-period-archive-limits.js";
import {
  assertFiscalPeriodArchivePayload,
  assertLegacyArchiveZipByteLength,
  invalidLegacyArchiveContentError,
  MAX_LEGACY_ARCHIVE_ZIP_FILES,
} from "../../src/domain/legacy/legacy-archive-zip.js";

const textEncoder = new TextEncoder();

export function createLegacyArchiveZip(
  payload: FiscalPeriodArchivePayload,
): Uint8Array {
  assertFiscalPeriodArchivePayload(payload);
  return createLegacyStoredZip([
    jsonFile("manifest.json", payload.manifest),
    jsonFile("fiscal-period.json", payload.fiscalPeriod),
    jsonFile("entries.json", payload.entries),
    jsonFile("fixed-assets.json", payload.fixedAssets),
    jsonFile("closings.json", payload.closings),
  ]);
}

export function createLegacyStoredZip(files: StoredZipFile[]): Uint8Array {
  if (files.length > MAX_LEGACY_ARCHIVE_ZIP_FILES) {
    throw invalidLegacyArchiveContentError(
      "archive zip contains too many files",
    );
  }
  if (
    files.some(
      (file) => file.bytes.length > MAX_FISCAL_PERIOD_ARCHIVE_FILE_BYTES,
    )
  ) {
    throw invalidLegacyArchiveContentError(
      "archive zip entry exceeds the size limit",
    );
  }
  const bytes = writeStoredZip(files);
  assertLegacyArchiveZipByteLength(bytes.length);
  return bytes;
}

function jsonFile(name: string, value: unknown): StoredZipFile {
  return {
    name,
    bytes: textEncoder.encode(`${JSON.stringify(value, null, 2)}\n`),
  };
}
