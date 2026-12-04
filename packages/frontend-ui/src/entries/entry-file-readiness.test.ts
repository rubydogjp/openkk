import { describe, expect, it } from "vitest";

import {
  ENTRIES_LOADING_FOR_FILE_MESSAGE,
  ENTRIES_NOT_LOADED_FOR_FILE_MESSAGE,
  entriesNotReadyForFileNotice,
} from "./entry-file-readiness.js";

describe("entriesNotReadyForFileNotice", () => {
  it("holds export and import back until the entries are read, so a backup is never taken of an empty list", () => {
    expect(
      entriesNotReadyForFileNotice({ loadFailed: false, loaded: false }),
    ).toEqual({ tone: "warning", message: ENTRIES_LOADING_FOR_FILE_MESSAGE });
  });

  it("says the entries could not be read when the load failed, even if an earlier list is held", () => {
    expect(
      entriesNotReadyForFileNotice({ loadFailed: true, loaded: true }),
    ).toEqual({ tone: "danger", message: ENTRIES_NOT_LOADED_FOR_FILE_MESSAGE });
  });

  it("lets files through once the entries are read", () => {
    expect(
      entriesNotReadyForFileNotice({ loadFailed: false, loaded: true }),
    ).toBeNull();
  });
});
