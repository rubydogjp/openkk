import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlatformPort } from "../ports/index.js";
import {
  fakeBackend,
  fakeConfig,
  fakeFiscalPeriod,
  fakeStorage,
  settle,
} from "../../test-support/fake-backend.js";
import { createRecordsBookFiles } from "./book-files/records-book-files.js";
import { createOpenkkDriver } from "./driver.js";

const STORED_CUSTOM_USER = JSON.stringify({
  kind: "custom",
  id: "custom-1",
  displayName: "保存された人",
  email: null,
  iconUrl: null,
  authProvider: "google",
});

function fakePlatform(stored: Record<string, string>): PlatformPort {
  return {
    appInstall: {
      getState: () => "unavailable",
      subscribe: () => () => {},
      request: async () => "unsupported",
    },
    offlineCache: { register: () => {} },
    storage: fakeStorage(stored),
    files: { save: () => {}, saveBookFile: async () => "saved" },
    navigation: {
      appUrl: (path) => path,
      openExternal: () => {},
      leaveTo: () => {},
      reloadAt: () => {},
    },
    print: { open: () => {} },
  };
}

describe("createOpenkkDriver", () => {
  it("is quiet until started, then brings every shared state up", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const driver = createOpenkkDriver(fakeConfig({}), {
      backend: fake.backend,
      platform: fakePlatform({ "test.fiscal_period_id": "fp-1" }),
      createBookFiles: null,
    });
    await settle();
    expect(fake.calls).toEqual([]);

    const stop = driver.start();
    await settle();

    expect(driver.app.getState().currentFiscalPeriod?.id).toBe("fp-1");
    expect(driver.entries.getState().accountOptions).toHaveLength(3);
    expect(fake.calls).toContain("maintenance.get");
    expect(fake.calls).toContain("fixedAssets.getAll");
    stop();
  });

  it("reads the master sets once for the entries and the fixed assets", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const driver = createOpenkkDriver(fakeConfig({}), {
      backend: fake.backend,
      platform: fakePlatform({ "test.fiscal_period_id": "fp-1" }),
      createBookFiles: null,
    });

    const stop = driver.start();
    await settle();

    expect(
      fake.calls.filter((call) => call === "masterData.getMasterSets"),
    ).toHaveLength(1);
    expect(driver.entries.getState().isFiscalPeriodLoaded("fp-1")).toBe(true);
    expect(driver.assist.getState().areFixedAssetsLoaded("fp-1")).toBe(true);
    stop();
  });

  it("runs closing through the shared fiscal period list", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const driver = createOpenkkDriver(fakeConfig({}), {
      backend: fake.backend,
      platform: fakePlatform({ "test.fiscal_period_id": "fp-1" }),
      createBookFiles: null,
    });
    driver.start();
    await settle();

    await driver.closing.runPreClosing("fp-1");
    expect(driver.app.getState().currentFiscalPeriod?.phase).toBe(
      "pre_closing",
    );

    await driver.closing.cancelPreClosing("fp-1");
    expect(driver.app.getState().currentFiscalPeriod?.phase).toBe(
      "journalizing",
    );
  });
  it("sends the book files' backend calls through the same session watch", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1", userId: "custom-1" }),
    );
    const storage = {
      "test.session": STORED_CUSTOM_USER,
      "test.fiscal_period_id": "fp-1",
    };
    const driver = createOpenkkDriver(fakeConfig({ authMode: "custom" }), {
      backend: fake.backend,
      platform: fakePlatform(storage),
      createBookFiles: (backend) =>
        createRecordsBookFiles({
          backend,
          bookFormat: {
            write: async () => new Uint8Array(),
            read: async () => [],
            problemOf: () => null,
          },
          platform: fakePlatform({}),
          bookOwnerUserId: "owner",
          fiscalPeriodIdInBook: (id) => id,
          now: () => new Date(2026, 5, 15).getTime(),
        }),
    });
    const stop = driver.start();
    await settle();
    expect(driver.app.getState().session?.user.id).toBe("custom-1");
    fake.rejectNext("fiscalPeriods.getAll", { statusCode: 401 });

    await expect(driver.bookFiles?.save("fp-1")).rejects.toEqual({
      statusCode: 401,
    });

    expect(driver.app.getState().session).toBeNull();
    stop();
  });

  describe("after it is stopped", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("asks the backend nothing more, even while maintenance is on", async () => {
      vi.useFakeTimers();
      const fake = fakeBackend();
      fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
      fake.maintenance.status = {
        enabled: true,
        title: "メンテナンス中",
        message: "しばらくお待ちください",
        updatedAt: null,
      };
      const driver = createOpenkkDriver(fakeConfig({}), {
        backend: fake.backend,
        platform: fakePlatform({ "test.fiscal_period_id": "fp-1" }),
        createBookFiles: null,
      });
      const stop = driver.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(driver.maintenance.getState().status?.enabled).toBe(true);
      await vi.advanceTimersByTimeAsync(30_000);
      const checksWhileRunning = fake.calls.filter(
        (call) => call === "maintenance.get",
      ).length;
      expect(checksWhileRunning).toBeGreaterThan(1);

      stop();
      await vi.advanceTimersByTimeAsync(120_000);

      expect(
        fake.calls.filter((call) => call === "maintenance.get"),
      ).toHaveLength(checksWhileRunning);
    });

    it("no longer tells that the day changed", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 0));
      const fake = fakeBackend();
      const driver = createOpenkkDriver(
        fakeConfig({
          clock: { kind: "system", today: () => new Date() },
        }),
        {
          backend: fake.backend,
          platform: fakePlatform({}),
          createBookFiles: null,
        },
      );
      const stop = driver.start();
      const seen: Date[] = [];
      driver.today.subscribe(() => seen.push(driver.today.getState()));

      stop();
      await vi.advanceTimersByTimeAsync(2 * 24 * 60 * 60 * 1000);

      expect(seen).toEqual([]);
    });
  });
});
