import { describe, expect, it, vi } from "vitest";

import type { OpenkkBackendApi } from "@rubydogjp/openkk-backend-api";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "./index.js";

describe("createOpenkkEmbeddedBackendAdapter", () => {
  it("throws API error DTOs instead of backend Error instances", async () => {
    const backendApi = embeddedBackendApi({
      fiscalPeriods: {
        async patch() {
          throw {
            messageForDeveloper:
              "Fiscal period fp-1 only allows document receipt completion after closing",
            messageForUser: "本締め後は書類の受け取り以外を変更できません",
            originalMessage: null,
            statusCode: 409,
            code: null,
          };
        },
      },
    });
    const api = createOpenkkEmbeddedBackendAdapter(
      backendApi,
      reportUnexpectedFailureToConsole,
    );

    await expect(
      api.fiscalPeriods.patch("fp-1", { name: "x" }),
    ).rejects.toEqual({
      messageForDeveloper:
        "Fiscal period fp-1 only allows document receipt completion after closing",
      messageForUser: "本締め後は書類の受け取り以外を変更できません",
      originalMessage: null,
      statusCode: 409,
      code: null,
    });
  });

  it("maps unknown backend failures to HTTP 500 without exposing details", async () => {
    const backendApi = embeddedBackendApi({
      fiscalPeriods: {
        async getAll() {
          throw new Error("database password leaked here\u001b[2J");
        },
      },
    });
    const api = createOpenkkEmbeddedBackendAdapter(
      backendApi,
      reportUnexpectedFailureToConsole,
    );

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(api.fiscalPeriods.getAll()).rejects.toEqual({
      messageForDeveloper: "fiscalPeriodsGetAll failed unexpectedly",
      messageForUser: "処理できませんでした。画面を再読み込みしてください。",
      originalMessage: null,
      statusCode: 500,
      code: null,
    });
    expect(logged).toHaveBeenCalledWith(
      "[openkk] fiscalPeriodsGetAll failed unexpectedly:",
      expect.stringContaining("database password leaked here\\u001b[2J"),
    );
    logged.mockRestore();
  });

  it("hands an unknown backend failure to the given reporter instead of the console", async () => {
    const failure = new Error("disk I/O error");
    const backendApi = embeddedBackendApi({
      fiscalPeriods: {
        async getAll() {
          throw failure;
        },
      },
    });
    const reported: Array<[unknown, string]> = [];
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const api = createOpenkkEmbeddedBackendAdapter(
      backendApi,
      (error, endpointKey) => {
        reported.push([error, endpointKey]);
      },
    );

    await expect(api.fiscalPeriods.getAll()).rejects.toMatchObject({
      statusCode: 500,
      originalMessage: null,
    });
    const consoleWasUsed = logged.mock.calls.length > 0;
    logged.mockRestore();

    expect(reported).toEqual([[failure, "fiscalPeriodsGetAll"]]);
    expect(consoleWasUsed).toBe(false);
  });

  it("preserves deliberate HTTP 500 AppError responses", async () => {
    const backendApi = embeddedBackendApi({
      fiscalPeriods: {
        async getAll() {
          throw {
            messageForDeveloper: "storage temporarily unavailable",
            messageForUser: "会計期間を読み込めませんでした",
            originalMessage: null,
            statusCode: 500,
            code: "storage_unavailable",
          };
        },
      },
    });
    const api = createOpenkkEmbeddedBackendAdapter(
      backendApi,
      reportUnexpectedFailureToConsole,
    );

    await expect(api.fiscalPeriods.getAll()).rejects.toEqual({
      messageForDeveloper: "storage temporarily unavailable",
      messageForUser: "会計期間を読み込めませんでした",
      originalMessage: null,
      statusCode: 500,
      code: "storage_unavailable",
    });
  });

  it("hands values over as an HTTP backend would: copies in both directions, without undefined properties", async () => {
    const received: unknown[] = [];
    const stamp = "2026-01-01T00:00:00.000Z";
    const stored = {
      id: "fp-1",
      userId: "user-1",
      name: "2026年分",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      phase: "journalizing",
      archiveStatus: "active",
      archivedAt: null,
      openingBalancesCompleted: true,
      documentsReceivedCompleted: false,
      masterSetId: "jp-2026",
      opening: { balanceLines: [], journals: [] },
      createdAt: stamp,
      updatedAt: stamp,
      notReturnedOverHttp: undefined,
    };
    const backendApi = embeddedBackendApi({
      fiscalPeriods: {
        async getAll() {
          return [stored] as unknown as Awaited<
            ReturnType<OpenkkBackendApi["fiscalPeriods"]["getAll"]>
          >;
        },
        async patch(_id, input) {
          received.push(input);
          (input as { name: string }).name = "バックエンドが書き換えた名前";
          return stored as unknown as Awaited<
            ReturnType<OpenkkBackendApi["fiscalPeriods"]["patch"]>
          >;
        },
      },
    });
    const api = createOpenkkEmbeddedBackendAdapter(
      backendApi,
      reportUnexpectedFailureToConsole,
    );
    const sent = { name: "呼び手の名前" };

    await api.fiscalPeriods.patch("fp-1", sent);
    const [first] = await api.fiscalPeriods.getAll();
    (first as { name: string }).name = "呼び手が書き換えた名前";
    const [second] = await api.fiscalPeriods.getAll();

    expect(sent.name).toBe("呼び手の名前");
    expect(received).toEqual([{ name: "バックエンドが書き換えた名前" }]);
    expect(received[0]).not.toBe(sent);
    expect(second!.name).toBe("2026年分");
    expect(Object.keys(second!)).not.toContain("notReturnedOverHttp");
  });
});

function embeddedBackendApi(
  overrides: Partial<{
    auth: Partial<OpenkkBackendApi["auth"]>;
    preClosings: Partial<OpenkkBackendApi["preClosings"]>;
    closings: Partial<OpenkkBackendApi["closings"]>;
    entries: Partial<OpenkkBackendApi["entries"]>;
    fiscalPeriods: Partial<OpenkkBackendApi["fiscalPeriods"]>;
    fixedAssets: Partial<OpenkkBackendApi["fixedAssets"]>;
    masterData: Partial<OpenkkBackendApi["masterData"]>;
  }>,
): OpenkkBackendApi {
  return {
    auth: {
      startSession: async () => ({ authUrl: "embedded://auth" }),
      completeSession: async () => ({ completionCode: "code" }),
      redeemCompletionCode: async () => ({
        userId: "user-1",
        displayName: null,
        email: null,
        iconUrl: null,
        authProvider: null,
      }),
      signOut: async () => undefined,
      ...overrides.auth,
    },
    preClosings: {
      run: async () => unused(),
      cancel: async () => unused(),
      ...overrides.preClosings,
    },
    closings: {
      run: async () => unused(),
      ...overrides.closings,
    },
    entries: {
      getAll: async () => [],
      create: async () => unused(),
      update: async () => unused(),
      remove: async () => undefined,
      importMany: async () => ({ importedCount: 0, entries: [] }),
      applyChanges: async () => undefined,
      ...overrides.entries,
    },
    fiscalPeriods: {
      getAll: async () => [],
      create: async () => unused(),
      createNext: async () => unused(),
      applyCarryover: async () => unused(),
      applyCarryoverFromArchive: async () => unused(),
      importArchived: async () => unused(),
      patch: async () => unused(),
      start: async () => unused(),
      remove: async () => undefined,
      ...overrides.fiscalPeriods,
    },
    fixedAssets: {
      getAll: async () => [],
      create: async () => unused(),
      patch: async () => unused(),
      remove: async () => undefined,
      ...overrides.fixedAssets,
    },
    masterData: {
      getBookAccounts: async () => [],
      getTaxCategories: async () => [],
      getBusinessCategories: async () => [],
      getMasterSets: async () => [],
      ...overrides.masterData,
    },
  };
}

function unused(): never {
  throw new Error("unexpected embedded backend method call");
}
