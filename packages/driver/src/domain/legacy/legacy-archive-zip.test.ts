import { describe, expect, it } from "vitest";

import {
  createLegacyArchiveZip,
  createLegacyStoredZip,
} from "../../../test-support/legacy/legacy-archive-zip.js";
import { AppError } from "../shared/app-error.js";
import {
  buildFiscalPeriodArchivePayload,
  FISCAL_PERIOD_ARCHIVE_FORMAT,
  FISCAL_PERIOD_ARCHIVE_VERSION,
} from "../archive/fiscal-period-archive.js";
import { writeStoredZip } from "../archive/stored-zip.js";
import { MAX_FISCAL_PERIOD_ARCHIVE_BYTES } from "../archive/fiscal-period-archive-limits.js";
import {
  assertLegacyArchiveZipByteLength,
  looksLikeLegacyArchiveZip,
  readLegacyArchiveZip,
} from "./legacy-archive-zip.js";

describe("readLegacyArchiveZip", () => {
  it("tells how to open a zip of books saved from the failed start, instead of calling it a broken archive", () => {
    const zip = createLegacyStoredZip([
      { name: "2026年分.openkk", bytes: new TextEncoder().encode("SQLite") },
    ]);

    expect(() => readLegacyArchiveZip(zip)).toThrow(
      expect.objectContaining({
        messageForUser:
          "この zip は帳簿をまとめて保存したファイルです。展開して、中の .openkk のファイルを 1 つずつ開いてください。",
      }),
    );
  });
});

describe("reading a zip that is not a sound archive", () => {
  const BROKEN =
    "圧縮済みファイルが破損している可能性があります。別のファイルを選択してください。";
  const UNSUPPORTED =
    "対応していない形式のファイルです。オープン会計で作成した圧縮済みファイルを選択してください。";
  const INVALID = "圧縮済みファイルの内容を確認できませんでした";
  const LOCAL_HEADER_METHOD_OFFSET = 8;
  const LOCAL_HEADER_COMPRESSED_SIZE_OFFSET = 18;
  const LOCAL_HEADER_UNCOMPRESSED_SIZE_OFFSET = 22;
  const OVERSIZED_ENTRY_BYTES = 33 * 1024 * 1024;
  const LOCAL_HEADER_SIZE = 30;
  const MAX_ARCHIVE_FILES = 32;

  function oneFileZip(): Uint8Array {
    return createLegacyStoredZip([
      { name: "a.json", bytes: new TextEncoder().encode("{}") },
    ]);
  }

  it.each([
    ["a file shorter than a zip's end record", new Uint8Array(4), BROKEN],
    [
      "an entry whose bytes do not match its checksum",
      (() => {
        const zip = oneFileZip();
        const firstDataByte = LOCAL_HEADER_SIZE + "a.json".length;
        zip[firstDataByte] = zip[firstDataByte]! ^ 0xff;
        return zip;
      })(),
      BROKEN,
    ],
    [
      "an entry that is compressed instead of stored",
      (() => {
        const zip = oneFileZip();
        zip[LOCAL_HEADER_METHOD_OFFSET] = 8;
        return zip;
      })(),
      UNSUPPORTED,
    ],
    [
      "more files than an archive holds",
      writeStoredZip(
        Array.from({ length: MAX_ARCHIVE_FILES + 1 }, (_, index) => ({
          name: `${index}.json`,
          bytes: new Uint8Array(0),
        })),
      ),
      INVALID,
    ],
    [
      "an entry larger than an archive file may be",
      (() => {
        const zip = oneFileZip();
        const view = new DataView(zip.buffer);
        view.setUint32(
          LOCAL_HEADER_COMPRESSED_SIZE_OFFSET,
          OVERSIZED_ENTRY_BYTES,
          true,
        );
        view.setUint32(
          LOCAL_HEADER_UNCOMPRESSED_SIZE_OFFSET,
          OVERSIZED_ENTRY_BYTES,
          true,
        );
        return zip;
      })(),
      INVALID,
    ],
    [
      "a file larger than an archive may be, before reading it",
      new Uint8Array(MAX_FISCAL_PERIOD_ARCHIVE_BYTES + 1),
      INVALID,
    ],
    [
      "the same file twice",
      writeStoredZip([
        { name: "a.json", bytes: new Uint8Array(0) },
        { name: "a.json", bytes: new Uint8Array(0) },
      ]),
      INVALID,
    ],
  ])("tells the user %s is not a sound archive", (_label, zip, message) => {
    expect(() => readLegacyArchiveZip(zip)).toThrow(
      expect.objectContaining({ messageForUser: message }),
    );
  });
});

describe("looksLikeLegacyArchiveZip", () => {
  it("recognizes a zip by its first bytes", () => {
    const zip = createLegacyStoredZip([
      { name: "a.json", bytes: new TextEncoder().encode("{}") },
    ]);

    expect(looksLikeLegacyArchiveZip(zip.subarray(0, 4))).toBe(true);
    expect(
      looksLikeLegacyArchiveZip(createLegacyStoredZip([]).subarray(0, 4)),
    ).toBe(true);
  });

  it("does not take a SQLite book or a short file for a zip", () => {
    expect(
      looksLikeLegacyArchiveZip(new TextEncoder().encode("SQLite format 3")),
    ).toBe(false);
    expect(looksLikeLegacyArchiveZip(new Uint8Array([0x50, 0x4b]))).toBe(false);
    expect(looksLikeLegacyArchiveZip(new Uint8Array(0))).toBe(false);
  });
});

describe("legacy archive zip contents", () => {
  it("writes and reads back the five files of the archive format", () => {
    expect(FISCAL_PERIOD_ARCHIVE_FORMAT).toBe("openkk.fiscal-period-archive");
    expect(FISCAL_PERIOD_ARCHIVE_VERSION).toBe(2);

    const zip = createLegacyArchiveZip(
      buildFiscalPeriodArchivePayload({
        createdAt: "2026-06-05T00:00:00.000Z",
        fiscalPeriod: {
          id: "fp-1",
          name: "2026年分",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        },
        entries: [],
        fixedAssets: [],
        closings: [],
      }),
    );
    const names = listZipEntryNames(zip).sort();
    expect(names).toEqual([
      "closings.json",
      "entries.json",
      "fiscal-period.json",
      "fixed-assets.json",
      "manifest.json",
    ]);

    const payload = readLegacyArchiveZip(zip);
    expect(payload.manifest.format).toBe("openkk.fiscal-period-archive");
    expect(payload.manifest.version).toBe(2);
  });

  it("rejects oversized input before a browser needs to allocate its bytes", () => {
    expect(() =>
      assertLegacyArchiveZipByteLength(MAX_FISCAL_PERIOD_ARCHIVE_BYTES),
    ).not.toThrow();
    expect(() =>
      assertLegacyArchiveZipByteLength(MAX_FISCAL_PERIOD_ARCHIVE_BYTES + 1),
    ).toThrow(/size limit/);
    expect(() => assertLegacyArchiveZipByteLength(Number.NaN)).toThrow(
      /size limit/,
    );
  });

  it("round-trips a fiscal period archive through a zip file, keeping null fields as null", () => {
    const payload = buildFiscalPeriodArchivePayload({
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriod: {
        id: "fp-1",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        archiveStatus: "archived",
      },
      entries: [{ id: "entry-1", fiscalPeriodId: "fp-1", localId: null }],
      fixedAssets: [
        {
          id: "asset-1",
          fiscalPeriodId: "fp-1",
          disposalDate: null,
          disposalPrice: null,
        },
      ],
      closings: [{ fiscalPeriodId: "fp-1", year: 2026, kind: "closing" }],
    });

    const read = readLegacyArchiveZip(createLegacyArchiveZip(payload));

    expect(read).toEqual(payload);
    expect(read.entries[0]).toMatchObject({ localId: null });
    expect(read.fixedAssets[0]).toMatchObject({
      disposalDate: null,
      disposalPrice: null,
    });
  });

  it("reads version 1 archives", () => {
    const current = buildFiscalPeriodArchivePayload({
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriod: {
        id: "fp-1",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
      entries: [{ id: "entry-1", localId: "" }],
      fixedAssets: [{ id: "asset-1", disposalDate: "", disposalPrice: 0 }],
      closings: [],
    });
    const version1 = {
      ...current,
      manifest: { ...current.manifest, version: 1 as const },
    };

    expect(readLegacyArchiveZip(createLegacyArchiveZip(version1))).toEqual(
      version1,
    );
  });

  it("rejects payloads with an unsupported manifest format", () => {
    const payload = buildFiscalPeriodArchivePayload({
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriod: {
        id: "fp-1",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
      entries: [],
      fixedAssets: [],
      closings: [],
    });
    expect(() =>
      createLegacyArchiveZip({
        ...payload,
        manifest: { ...payload.manifest, format: "wrong" as never },
      }),
    ).toThrow(/format/);
  });

  it("rejects archives whose period id does not match the manifest", () => {
    const payload = buildFiscalPeriodArchivePayload({
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriod: {
        id: "fp-1",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
      entries: [],
      fixedAssets: [],
      closings: [],
    });

    expect(() =>
      createLegacyArchiveZip({
        ...payload,
        fiscalPeriod: { ...payload.fiscalPeriod, id: "fp-other" },
      }),
    ).toThrow(/manifest/);
  });

  it("rejects archives with corrupted zip entry bytes", () => {
    const payload = buildFiscalPeriodArchivePayload({
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriod: {
        id: "fp-1",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
      entries: [{ id: "entry-1", fiscalPeriodId: "fp-1" }],
      fixedAssets: [],
      closings: [],
    });
    const zip = createLegacyArchiveZip(payload);
    const corrupted = new Uint8Array(zip);
    const index = findBytePattern(
      corrupted,
      new TextEncoder().encode("entry-1"),
    );
    expect(index).toBeGreaterThanOrEqual(0);
    corrupted[index]! ^= 0xff;

    const error = captureError(() => readLegacyArchiveZip(corrupted));
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain("checksum");
    expect((error as AppError).messageForUser).toContain("破損");
  });

  it("rejects invalid UTF-8 in JSON even when its checksum is valid", () => {
    const zip = createLegacyArchiveZip(
      buildFiscalPeriodArchivePayload({
        createdAt: "2026-06-05T00:00:00.000Z",
        fiscalPeriod: {
          id: "fp-1",
          name: "2026年分",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        },
        entries: [{ id: "entry-1", fiscalPeriodId: "fp-1" }],
        fixedAssets: [],
        closings: [],
      }),
    );
    const invalidUtf8 = mutateStoredZipEntry(zip, "entries.json", (bytes) => {
      const index = findBytePattern(bytes, new TextEncoder().encode("entry-1"));
      expect(index).toBeGreaterThanOrEqual(0);
      bytes[index] = 0xff;
    });

    const error = captureError(() => readLegacyArchiveZip(invalidUtf8));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain("json parse");
    expect((error as AppError).messageForUser).toContain("データ形式");
  });

  it("rejects invalid UTF-8 in zip filenames", () => {
    const zip = createLegacyArchiveZip(
      buildFiscalPeriodArchivePayload({
        createdAt: "2026-06-05T00:00:00.000Z",
        fiscalPeriod: {
          id: "fp-1",
          name: "2026年分",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        },
        entries: [],
        fixedAssets: [],
        closings: [],
      }),
    );
    const invalidUtf8 = new Uint8Array(zip);
    const localName = findBytePattern(
      invalidUtf8,
      new TextEncoder().encode("manifest.json"),
    );
    expect(localName).toBeGreaterThanOrEqual(0);
    invalidUtf8[localName] = 0xff;

    const error = captureError(() => readLegacyArchiveZip(invalidUtf8));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain("UTF-8");
    expect((error as AppError).messageForUser).toContain("破損");
  });

  it("rejects an archive truncated before its central directory", () => {
    const zip = createLegacyArchiveZip(
      buildFiscalPeriodArchivePayload({
        createdAt: "2026-06-05T00:00:00.000Z",
        fiscalPeriod: {
          id: "fp-1",
          name: "2026年分",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        },
        entries: [],
        fixedAssets: [],
        closings: [],
      }),
    );
    const centralDirectoryOffset = findBytePattern(
      zip,
      new Uint8Array([0x50, 0x4b, 0x01, 0x02]),
    );
    const truncated = zip.slice(0, centralDirectoryOffset);

    const error = captureError(() => readLegacyArchiveZip(truncated));
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain("end record");
    expect((error as AppError).messageForUser).toContain("破損");
  });

  it("rejects central-directory metadata that disagrees with local headers", () => {
    const zip = createLegacyArchiveZip(
      buildFiscalPeriodArchivePayload({
        createdAt: "2026-06-05T00:00:00.000Z",
        fiscalPeriod: {
          id: "fp-1",
          name: "2026年分",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        },
        entries: [],
        fixedAssets: [],
        closings: [],
      }),
    );
    const corrupted = new Uint8Array(zip);
    const centralDirectoryOffset = findBytePattern(
      corrupted,
      new Uint8Array([0x50, 0x4b, 0x01, 0x02]),
    );
    expect(centralDirectoryOffset).toBeGreaterThan(0);
    const centralView = new DataView(
      corrupted.buffer,
      corrupted.byteOffset + centralDirectoryOffset,
    );
    centralView.setUint32(16, centralView.getUint32(16, true) ^ 1, true);

    const error = captureError(() => readLegacyArchiveZip(corrupted));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain(
      "central directory",
    );
    expect((error as AppError).messageForUser).toContain("破損");
  });

  it("rejects archives with duplicate zip entries", () => {
    const payload = buildFiscalPeriodArchivePayload({
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriod: {
        id: "fp-1",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
      entries: [],
      fixedAssets: [],
      closings: [],
    });
    const zip = createLegacyArchiveZip(payload);
    const duplicated = duplicateFirstLocalZipEntry(zip);

    const error = captureError(() => readLegacyArchiveZip(duplicated));

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain("duplicate");
    expect((error as AppError).messageForUser).toContain("内容を確認");
  });

  it("throws AppError when archive content is invalid", () => {
    const payload = buildFiscalPeriodArchivePayload({
      createdAt: "2026-06-05T00:00:00.000Z",
      fiscalPeriod: {
        id: "fp-1",
        name: "2026年分",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
      entries: [],
      fixedAssets: [],
      closings: [],
    });

    const error = captureError(() =>
      createLegacyArchiveZip({
        ...payload,
        manifest: { ...payload.manifest, version: 999 as never },
      }),
    );

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).messageForDeveloper).toContain("version");
    expect((error as AppError).messageForUser).toContain("内容を確認");
  });
});

function listZipEntryNames(zip: Uint8Array): string[] {
  const decoder = new TextDecoder();
  const names: string[] = [];
  let offset = 0;
  while (offset + 4 <= zip.length) {
    const view = new DataView(zip.buffer, zip.byteOffset + offset);
    if (view.getUint32(0, true) !== 0x04034b50) break;
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const compressedSize = view.getUint32(18, true);
    names.push(
      decoder.decode(zip.slice(offset + 30, offset + 30 + nameLength)),
    );
    offset += 30 + nameLength + extraLength + compressedSize;
  }
  return names;
}

function captureError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected function to throw");
}

function findBytePattern(haystack: Uint8Array, needle: Uint8Array): number {
  for (let index = 0; index <= haystack.length - needle.length; index += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[index + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return index;
  }
  return -1;
}

function duplicateFirstLocalZipEntry(zip: Uint8Array): Uint8Array {
  const view = new DataView(zip.buffer, zip.byteOffset);
  const compressedSize = view.getUint32(18, true);
  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  const localEntryEnd = 30 + nameLength + extraLength + compressedSize;
  const centralDirectoryOffset = findBytePattern(
    zip,
    new Uint8Array([0x50, 0x4b, 0x01, 0x02]),
  );
  expect(centralDirectoryOffset).toBeGreaterThan(localEntryEnd);

  const output = new Uint8Array(zip.length + localEntryEnd);
  output.set(zip.slice(0, centralDirectoryOffset), 0);
  output.set(zip.slice(0, localEntryEnd), centralDirectoryOffset);
  output.set(
    zip.slice(centralDirectoryOffset),
    centralDirectoryOffset + localEntryEnd,
  );
  const endView = new DataView(
    output.buffer,
    output.byteOffset + output.length - 22,
    22,
  );
  endView.setUint32(16, centralDirectoryOffset + localEntryEnd, true);
  return output;
}

function mutateStoredZipEntry(
  zip: Uint8Array,
  targetName: string,
  mutate: (bytes: Uint8Array) => void,
): Uint8Array {
  const output = new Uint8Array(zip);
  const decoder = new TextDecoder();
  let localOffset = 0;
  let targetLocalOffset = -1;
  let targetDataStart = -1;
  let targetDataEnd = -1;
  while (localOffset + 30 <= output.length) {
    const view = new DataView(
      output.buffer,
      output.byteOffset + localOffset,
      output.length - localOffset,
    );
    if (view.getUint32(0, true) !== 0x04034b50) break;
    const compressedSize = view.getUint32(18, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const name = decoder.decode(
      output.slice(localOffset + 30, localOffset + 30 + nameLength),
    );
    const dataStart = localOffset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + compressedSize;
    if (name === targetName) {
      targetLocalOffset = localOffset;
      targetDataStart = dataStart;
      targetDataEnd = dataEnd;
      break;
    }
    localOffset = dataEnd;
  }
  expect(targetLocalOffset).toBeGreaterThanOrEqual(0);
  const data = output.slice(targetDataStart, targetDataEnd);
  mutate(data);
  output.set(data, targetDataStart);
  const crc = testCrc32(data);
  new DataView(output.buffer, output.byteOffset + targetLocalOffset).setUint32(
    14,
    crc,
    true,
  );

  let centralOffset = findBytePattern(
    output,
    new Uint8Array([0x50, 0x4b, 0x01, 0x02]),
  );
  let centralUpdated = false;
  while (centralOffset >= 0 && centralOffset + 46 <= output.length) {
    const view = new DataView(
      output.buffer,
      output.byteOffset + centralOffset,
      output.length - centralOffset,
    );
    if (view.getUint32(0, true) !== 0x02014b50) break;
    const nameLength = view.getUint16(28, true);
    const extraLength = view.getUint16(30, true);
    const commentLength = view.getUint16(32, true);
    const name = decoder.decode(
      output.slice(centralOffset + 46, centralOffset + 46 + nameLength),
    );
    if (name === targetName) {
      view.setUint32(16, crc, true);
      centralUpdated = true;
      break;
    }
    centralOffset += 46 + nameLength + extraLength + commentLength;
  }
  expect(centralUpdated).toBe(true);
  return output;
}

function testCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
