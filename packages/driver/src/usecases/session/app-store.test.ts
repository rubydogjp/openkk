import { describe, expect, it } from "vitest";

import {
  AppError,
  DEFAULT_EDITING_POLICY,
  DEFAULT_FISCAL_PERIOD_POLICY,
} from "../../domain/index.js";
import {
  fakeBackend,
  fakeConfig,
  fakeFiscalPeriod,
  fakeStorage,
  holdFirstAnswer,
  settle,
} from "../../../test-support/fake-backend.js";
import { createOpenkkAppStore } from "./app-store.js";

const STORED_CUSTOM_USER = JSON.stringify({
  kind: "custom",
  id: "custom-1",
  displayName: "保存された人",
  email: null,
  iconUrl: null,
  authProvider: "google",
});

describe("createOpenkkAppStore", () => {
  it("makes stale an operation that started while signing out", async () => {
    const fake = fakeBackend();
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();
    const release = fake.holdNext("auth.signOut");

    const signingOut = store.getState().signOut();
    const startedWhileSigningOut = store
      .getState()
      .captureAuthOperationVersion();
    release();
    await signingOut;

    expect(
      store.getState().isAuthOperationCurrent(startedWhileSigningOut),
    ).toBe(false);
  });

  it("does nothing until it is started", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({ "test.fiscal_period_id": "fp-1" }),
    });
    await settle();

    expect(fake.calls).toEqual([]);
    expect(store.getState().isReady).toBe(false);
    expect(store.getState().currentFiscalPeriodId).toBeNull();
  });

  it("leaves no period selected when the configured first period is deleted or no longer listed, and falls back to it only while it is there", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-2026" }),
      fakeFiscalPeriod({ id: "fp-2025" }),
    );
    const store = createOpenkkAppStore({
      config: fakeConfig({ initialFiscalPeriodId: "fp-2026" }),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();
    expect(store.getState().currentFiscalPeriodId).toBe("fp-2026");

    store.getState().selectFiscalPeriod("fp-2025");
    await store.getState().discardFiscalPeriod("fp-2025");
    expect(store.getState().currentFiscalPeriodId).toBe("fp-2026");

    await store.getState().discardFiscalPeriod("fp-2026");
    expect(store.getState().currentFiscalPeriodId).toBeNull();
    store.getState().clearFiscalPeriod();
    expect(store.getState().currentFiscalPeriodId).toBeNull();
  });

  it("takes a period off the list when it was already removed elsewhere, and keeps it when the removal fails for another reason", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-2026" }),
      fakeFiscalPeriod({ id: "fp-2025" }),
    );
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();
    store.getState().selectFiscalPeriod("fp-2025");
    fake.fiscalPeriods.splice(1, 1);

    await store.getState().discardFiscalPeriod("fp-2025");
    const failure = new AppError({
      messageForDeveloper: "fake: removal failed",
      messageForUser: "削除できませんでした",
      originalMessage: null,
      statusCode: 500,
      code: null,
    });
    fake.rejectNext("fiscalPeriods.remove", failure);
    const failed = store.getState().discardFiscalPeriod("fp-2026");

    await expect(failed).rejects.toBe(failure);
    expect(store.getState().fiscalPeriods.map((period) => period.id)).toEqual([
      "fp-2026",
    ]);
    expect(store.getState().currentFiscalPeriodId).toBeNull();
  });

  it("restores the selected fiscal period and loads the list on start", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({ "test.fiscal_period_id": "fp-1" }),
    });

    store.start();
    expect(store.getState().isReady).toBe(true);
    expect(store.getState().fiscalPeriodsLoaded).toBe(false);
    expect(store.getState().currentFiscalPeriodId).toBe("fp-1");
    await settle();
    expect(store.getState().fiscalPeriodsLoaded).toBe(true);

    expect(store.getState().fiscalPeriods.map((period) => period.id)).toEqual([
      "fp-1",
    ]);
    expect(store.getState().currentFiscalPeriod?.name).toBe("2026年");
  });

  it("forgets a stored fiscal period that no longer exists", async () => {
    const fake = fakeBackend();
    const storage = fakeStorage({ "test.fiscal_period_id": "fp-gone" });
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage,
    });

    store.start();
    await settle();

    expect(store.getState().currentFiscalPeriodId).toBeNull();
    expect(storage.items.has("test.fiscal_period_id")).toBe(false);
  });

  it("remembers a period to select when the app starts again, without changing what is selected now", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const storage = fakeStorage({ "test.fiscal_period_id": "fp-1" });
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage,
    });
    store.start();
    await settle();

    store.getState().selectFiscalPeriodOnNextStart("fp-imported");

    expect(store.getState().currentFiscalPeriodId).toBe("fp-1");
    expect(storage.items.get("test.fiscal_period_id")).toBe("fp-imported");
  });

  it("selects and remembers a fiscal period it creates", async () => {
    const fake = fakeBackend();
    const storage = fakeStorage({});
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage,
    });
    store.start();
    await settle();

    const createdId = await store.getState().createFiscalPeriod({
      name: "2027年",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });

    expect(store.getState().currentFiscalPeriodId).toBe(createdId);
    expect(store.getState().currentFiscalPeriod?.name).toBe("2027年");
    expect(storage.items.get("test.fiscal_period_id")).toBe(createdId);
  });

  it("selects and remembers the next fiscal period it creates", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({
        id: "fp-2026",
        phase: "post_closing",
        documentsReceivedCompleted: true,
      }),
    );
    const storage = fakeStorage({});
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage,
    });
    store.start();
    await settle();
    store.getState().selectFiscalPeriod("fp-2026");

    const createdId = await store.getState().createNextFiscalPeriod({
      sourceFiscalPeriodId: "fp-2026",
      name: "2027年",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
      carryBalances: true,
      reversalEntryIds: [],
      carryFixedAssets: true,
    });

    expect(store.getState().currentFiscalPeriodId).toBe(createdId);
    expect(store.getState().currentFiscalPeriod?.name).toBe("2027年");
    expect(storage.items.get("test.fiscal_period_id")).toBe(createdId);
  });

  it("leaves out the period it carried over from when the backend removes it with the next one", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({
        id: "fp-2026",
        phase: "post_closing",
        documentsReceivedCompleted: true,
      }),
    );
    const createNext = fake.backend.fiscalPeriods.createNext;
    fake.backend.fiscalPeriods.createNext = async (input) => {
      const created = await createNext(input);
      fake.fiscalPeriods.splice(
        fake.fiscalPeriods.findIndex(
          (period) => period.id === input.sourceFiscalPeriodId,
        ),
        1,
      );
      return created;
    };
    const store = createOpenkkAppStore({
      config: fakeConfig({
        fiscalPeriodPolicy: {
          ...DEFAULT_FISCAL_PERIOD_POLICY,
          nextFiscalPeriodRemovesSource: true,
        },
      }),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();
    store.getState().selectFiscalPeriod("fp-2026");

    const createdId = await store.getState().createNextFiscalPeriod({
      sourceFiscalPeriodId: "fp-2026",
      name: "2027年",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
      carryBalances: true,
      reversalEntryIds: [],
      carryFixedAssets: true,
    });
    await settle();

    expect(store.getState().fiscalPeriods.map((period) => period.id)).toEqual([
      createdId,
    ]);
    expect(store.getState().currentFiscalPeriodId).toBe(createdId);
  });

  it("drops a period list that a change made stale and reads the list again", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const held = holdFirstAnswer(fake.backend.fiscalPeriods.getAll);
    fake.backend.fiscalPeriods.getAll = held.read;
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();

    await store.getState().createFiscalPeriod({
      name: "2027年",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
    held.release();
    await settle();

    expect(
      store
        .getState()
        .fiscalPeriods.map((period) => period.id)
        .sort(),
    ).toEqual(["fp-1", store.getState().currentFiscalPeriodId].sort());
  });

  it("keeps the same state object until something changes", async () => {
    const fake = fakeBackend();
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();
    const notifications: number[] = [];
    store.subscribe(() => notifications.push(notifications.length));

    const before = store.getState();
    expect(store.getState()).toBe(before);
    store.getState().selectFiscalPeriod("fp-9");

    expect(store.getState()).not.toBe(before);
    expect(notifications).toEqual([0]);
  });

  it("resolves a patch against the latest fiscal period", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1", name: "前の名前" }));
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();
    const staleState = store.getState();
    await staleState.updateFiscalPeriod("fp-1", { name: "途中の名前" });

    const updated = await staleState.updateFiscalPeriod("fp-1", (current) => ({
      name: `${current.name}の次`,
    }));

    expect(updated).toBe(true);
    expect(store.getState().fiscalPeriods[0]?.name).toBe("途中の名前の次");
  });

  it("ignores a fiscal period list that arrives after stop", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    const release = fake.holdNext("fiscalPeriods.getAll");

    const stop = store.start();
    stop();
    release();
    await settle();

    expect(store.getState().fiscalPeriods).toEqual([]);
  });

  it("loads again when started a second time", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });

    store.start()();
    store.start();
    await settle();

    expect(store.getState().fiscalPeriods).toHaveLength(1);
  });

  it("keeps the load error and clears it on a successful reload", async () => {
    const fake = fakeBackend();
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    const failure = new Error("offline");
    fake.rejectNext("fiscalPeriods.getAll", failure);
    store.start();
    await settle();
    expect(store.getState().fiscalPeriodLoadError).toBe(failure);

    store.getState().reloadFiscalPeriods();
    await settle();

    expect(store.getState().fiscalPeriodLoadError).toBeNull();
  });

  it("refuses to change data while editing is locked", async () => {
    const fake = fakeBackend();
    const store = createOpenkkAppStore({
      config: fakeConfig({
        editingPolicy: { ...DEFAULT_EDITING_POLICY, locked: true },
      }),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();

    await expect(
      store.getState().createFiscalPeriod({
        name: "2027年",
        startDate: "2027-01-01",
        endDate: "2027-12-31",
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect(fake.calls).not.toContain("fiscalPeriods.create");
  });

  it("restores a stored custom user and remembers it", async () => {
    const fake = fakeBackend();
    const storage = fakeStorage({ "test.session": STORED_CUSTOM_USER });
    const store = createOpenkkAppStore({
      config: fakeConfig({ authMode: "custom" }),
      backend: fake.backend,
      storage,
    });
    expect(store.getState().session).toBeNull();

    store.start();
    await settle();

    expect(store.getState().session?.user.id).toBe("custom-1");
    expect(storage.items.has("test.session")).toBe(true);
    expect(fake.calls).toContain("fiscalPeriods.getAll");
  });

  it("keeps the same state when the selected period is selected again", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(fakeFiscalPeriod({ id: "fp-1" }));
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({ "test.fiscal_period_id": "fp-1" }),
    });
    store.start();
    await settle();
    const before = store.getState();
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });

    before.selectFiscalPeriod("fp-1");

    expect(store.getState()).toBe(before);
    expect(notified).toBe(0);
  });

  it("returns to signed out when the backend answers 401", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1", userId: "custom-1" }),
    );
    const storage = fakeStorage({ "test.session": STORED_CUSTOM_USER });
    const store = createOpenkkAppStore({
      config: fakeConfig({ authMode: "custom" }),
      backend: fake.backend,
      storage,
    });
    store.start();
    await settle();
    fake.rejectNext("entries.getAll", { statusCode: 401 });

    await expect(store.backend.entries.getAll("fp-1")).rejects.toEqual({
      statusCode: 401,
    });

    expect(store.getState().session).toBeNull();
    expect(store.getState().fiscalPeriods).toEqual([]);
    expect(storage.items.has("test.session")).toBe(false);
  });

  it("signs in through the completion code and loads that user's periods", async () => {
    const fake = fakeBackend();
    fake.fiscalPeriods.push(
      fakeFiscalPeriod({ id: "fp-1", userId: "custom-1" }),
    );
    const storage = fakeStorage({});
    const store = createOpenkkAppStore({
      config: fakeConfig({ authMode: "custom" }),
      backend: fake.backend,
      storage,
    });
    store.start();
    await settle();
    expect(fake.calls).not.toContain("fiscalPeriods.getAll");

    const user = await store.getState().completeSignIn("state", "code");
    await settle();

    expect(user.id).toBe("custom-1");
    expect(store.getState().session?.user.displayName).toBe("サインインした人");
    expect(store.getState().fiscalPeriods).toHaveLength(1);
    expect(JSON.parse(storage.items.get("test.session") ?? "null").id).toBe(
      "custom-1",
    );
  });

  it("only syncs a fiscal period that belongs to the signed-in user", async () => {
    const fake = fakeBackend();
    const store = createOpenkkAppStore({
      config: fakeConfig({}),
      backend: fake.backend,
      storage: fakeStorage({}),
    });
    store.start();
    await settle();

    store
      .getState()
      .syncFiscalPeriod(
        fakeFiscalPeriod({ id: "fp-other", userId: "someone-else" }),
      );
    store.getState().syncFiscalPeriod(fakeFiscalPeriod({ id: "fp-mine" }));

    expect(store.getState().fiscalPeriods.map((period) => period.id)).toEqual([
      "fp-mine",
    ]);
  });
});
