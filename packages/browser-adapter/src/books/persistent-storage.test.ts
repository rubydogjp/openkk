import { afterEach, describe, expect, it, vi } from "vitest";

import {
  browserPersistentStorage,
  type PersistentStorage,
  requestPersistentStorage,
} from "./persistent-storage.js";

function fakeStorage(persisted: boolean, granted: boolean) {
  return {
    persisted: vi.fn(async () => persisted),
    persist: vi.fn(async () => granted),
  };
}

describe("requestPersistentStorage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does nothing when the browser has no storage manager", async () => {
    await expect(requestPersistentStorage(null)).resolves.toBeUndefined();
  });

  it("does not ask again once the browser already keeps the data", async () => {
    const storage = fakeStorage(true, true);

    await requestPersistentStorage(storage);

    expect(storage.persist).not.toHaveBeenCalled();
  });

  it("asks the browser to keep the data, whatever it answers", async () => {
    const granting = fakeStorage(false, true);
    const denying = fakeStorage(false, false);

    await requestPersistentStorage(granting);
    await requestPersistentStorage(denying);

    expect(granting.persist).toHaveBeenCalledTimes(1);
    expect(denying.persist).toHaveBeenCalledTimes(1);
  });

  it("only warns instead of throwing when the browser refuses to answer", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage: PersistentStorage = {
      persisted: async () => {
        throw new Error("storage access blocked");
      },
      persist: async () => true,
    };

    await expect(requestPersistentStorage(storage)).resolves.toBeUndefined();
    expect(warned).toHaveBeenCalledTimes(1);
  });
});

describe("browserPersistentStorage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the navigator storage manager when it can persist data", () => {
    const storage = fakeStorage(false, true);
    vi.stubGlobal("navigator", { storage });

    expect(browserPersistentStorage()).toBe(storage);
  });

  it("returns null when the browser cannot persist data", () => {
    vi.stubGlobal("navigator", { storage: { estimate: async () => ({}) } });
    expect(browserPersistentStorage()).toBeNull();

    vi.stubGlobal("navigator", {});
    expect(browserPersistentStorage()).toBeNull();
  });
});
