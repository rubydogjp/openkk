import { describe, expect, it } from "vitest";

import type { OpenkkDbPort } from "@rubydogjp/openkk-engine";

import { createOpenkkBackendApi } from "./index.js";

const NO_DB: OpenkkDbPort = new Proxy({} as OpenkkDbPort, {
  get(_target, name) {
    throw new Error(`the sign-in entrance read the storage: ${String(name)}`);
  },
});

describe("auth entrance", () => {
  it("answers a blank sign-in argument with a rejected promise, as every other call does", async () => {
    const { auth } = createOpenkkBackendApi(NO_DB, { userId: "user-1" });

    const calls = [
      () => auth.startSession(" "),
      () => auth.completeSession("", "code"),
      () => auth.completeSession("state", ""),
    ];

    for (const call of calls) {
      let answer: Promise<unknown> | null = null;
      expect(() => {
        answer = call();
      }).not.toThrow();
      await expect(answer).rejects.toMatchObject({ statusCode: 400 });
    }
  });
});
