import { describe, expect, it } from "vitest";

import { ExclusiveActionLock } from "./exclusive-action-lock.js";

describe("ExclusiveActionLock", () => {
  it("rejects a duplicate action until the first action releases", () => {
    const lock = new ExclusiveActionLock();
    const release = lock.tryAcquire();

    expect(release).toBeTypeOf("function");
    expect(lock.isLocked).toBe(true);
    expect(lock.tryAcquire()).toBeNull();

    release?.();
    expect(lock.isLocked).toBe(false);
    expect(lock.tryAcquire()).toBeTypeOf("function");
  });

  it("keeps the next action's lock when an earlier release is called again", () => {
    const lock = new ExclusiveActionLock();
    const releaseFirst = lock.tryAcquire();
    releaseFirst?.();
    expect(lock.tryAcquire()).toBeTypeOf("function");

    releaseFirst?.();

    expect(lock.isLocked).toBe(true);
    expect(lock.tryAcquire()).toBeNull();
  });
});
