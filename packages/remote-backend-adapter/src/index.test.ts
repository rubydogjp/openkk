import { describe, expect, it } from "vitest";

import {
  createRemoteBackendAdapter,
  remoteBackendRequestOf,
  type RemoteBackendRequest,
} from "./index.js";

const ENTRY_INPUT = {
  date: "2026-05-01",
  description: "文房具",
  localId: null,
  businessRate: 1,
  lines: [],
};

describe("remoteBackendRequestOf", () => {
  it("puts the path values only in the path, encoded", () => {
    expect(
      remoteBackendRequestOf("entryUpdate", {
        fiscalPeriodId: "fp 1",
        id: "a/b",
        input: ENTRY_INPUT,
      }),
    ).toEqual({
      method: "PUT",
      path: "/fiscal-periods/fp%201/entries/a%2Fb",
      body: ENTRY_INPUT,
      requiresSession: true,
    });
  });

  it.each([
    {
      name: "sends the changes themselves",
      request: remoteBackendRequestOf("entryApplyChanges", {
        fiscalPeriodId: "fp",
        changes: { updates: [], creates: [], removeIds: ["e1"] },
      }),
      body: { updates: [], creates: [], removeIds: ["e1"] },
    },
    {
      name: "sends the other values as an object",
      request: remoteBackendRequestOf("closingRun", {
        fiscalPeriodId: "fp",
        entries: [],
      }),
      body: { entries: [] },
    },
    {
      name: "sends no body when nothing is left after the path",
      request: remoteBackendRequestOf("preClosingRun", {
        fiscalPeriodId: "fp",
      }),
      body: null,
    },
    {
      name: "sends no body with GET",
      request: remoteBackendRequestOf("entriesGetAll", {
        fiscalPeriodId: "fp",
      }),
      body: null,
    },
  ])("$name", ({ request, body }) => {
    expect(request.body).toEqual(body);
  });

  it("asks for the session on every endpoint but the sign-in and sign-out ones", () => {
    expect(
      remoteBackendRequestOf("authRedeemCompletionCode", {
        completionCode: "code",
      }).requiresSession,
    ).toBe(false);
    expect(remoteBackendRequestOf("authSignOut", {}).requiresSession).toBe(
      false,
    );
    expect(
      remoteBackendRequestOf("fiscalPeriodsGetAll", {}).requiresSession,
    ).toBe(true);
  });
});

describe("createRemoteBackendAdapter", () => {
  it("rejects with the error the backend answered, keeping the HTTP status", async () => {
    const backend = createRemoteBackendAdapter(async () => ({
      status: 409,
      body: {
        messageForDeveloper: "number in use",
        messageForUser: "この仕訳番号はすでに使われています",
        originalMessage: null,
        statusCode: null,
        code: null,
      },
    }));

    await expect(backend.entries.create("fp", ENTRY_INPUT)).rejects.toEqual({
      messageForDeveloper: "number in use",
      messageForUser: "この仕訳番号はすでに使われています",
      originalMessage: null,
      statusCode: 409,
      code: null,
    });
  });

  it("rejects with a connection error when the transport fails", async () => {
    const sent: RemoteBackendRequest[] = [];
    const backend = createRemoteBackendAdapter(async (request) => {
      sent.push(request);
      throw new TypeError("Failed to fetch");
    });

    await expect(backend.fiscalPeriods.getAll()).rejects.toMatchObject({
      messageForUser: "サーバーに接続できませんでした",
      originalMessage: "Failed to fetch",
      statusCode: null,
    });
    expect(sent).toHaveLength(1);
  });
});
