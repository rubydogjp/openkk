import { describe, expect, it } from "vitest";

import { browserBootFailureOf } from "./boot-failure.js";

const SECURITY_ERROR = new DOMException(
  "Security error when calling GetDirectory",
  "SecurityError",
);

describe("browserBootFailureOf", () => {
  it("tells that the address cannot keep the books outside a secure context", () => {
    expect(browserBootFailureOf(new Error("no locks"), false)).toBe(
      "insecure_address",
    );
  });

  it("tells that this window cannot keep the books when the browser refuses its storage, also behind other errors", () => {
    expect(browserBootFailureOf(SECURITY_ERROR, true)).toBe(
      "storage_blocked_in_this_window",
    );
    expect(
      browserBootFailureOf(
        new Error("the books could not be opened", {
          cause: new AggregateError([new Error("other"), SECURITY_ERROR]),
        }),
        true,
      ),
    ).toBe("storage_blocked_in_this_window");
  });

  it("knows no reason for other failures", () => {
    const looping: { name: string; cause: unknown } = {
      name: "Error",
      cause: null,
    };
    looping.cause = looping;

    expect(browserBootFailureOf(new Error("disk is full"), true)).toBeNull();
    expect(browserBootFailureOf(looping, true)).toBeNull();
  });
});
