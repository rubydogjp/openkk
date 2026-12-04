import { afterEach, describe, expect, it, vi } from "vitest";

import { browserOfflineCache } from "./offline-cache.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browserOfflineCache", () => {
  it("registers the service worker with an encoded build version", () => {
    const register = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", {
      serviceWorker: { register, controller: null, addEventListener() {} },
    });

    browserOfflineCache.register("/sw.js", "build 1");

    expect(register).toHaveBeenCalledWith("/sw.js?v=build%201");
  });

  it("tells the worker that serves the page, and every worker that takes it over, the build of the page", () => {
    const postMessage = vi.fn();
    const listeners: Array<() => void> = [];
    const serviceWorker = {
      register: vi.fn(async () => undefined),
      controller: { postMessage } as { postMessage: typeof postMessage } | null,
      addEventListener: (type: string, listener: () => void) => {
        if (type === "controllerchange") listeners.push(listener);
      },
    };
    vi.stubGlobal("navigator", { serviceWorker });

    browserOfflineCache.register("/sw.js", "build-1");
    const takingOver = vi.fn();
    serviceWorker.controller = { postMessage: takingOver };
    for (const listener of listeners) listener();

    expect(postMessage).toHaveBeenCalledWith({
      type: "openkk-page-build",
      build: "build-1",
    });
    expect(takingOver).toHaveBeenCalledWith({
      type: "openkk-page-build",
      build: "build-1",
    });
  });

  it("does nothing where service workers are unsupported", () => {
    vi.stubGlobal("navigator", {});

    expect(() => browserOfflineCache.register("/sw.js", "1")).not.toThrow();
  });
});
