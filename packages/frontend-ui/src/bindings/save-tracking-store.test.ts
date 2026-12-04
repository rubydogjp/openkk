import { describe, expect, it } from "vitest";

import { saveTrackingStore } from "./save-tracking-store.js";

function trackingOf(books: () => ReadonlyArray<{ key: string; kind: string }>) {
  return {
    subscribe: () => () => {},
    getUnreadableBooks: books,
  };
}

describe("saveTrackingStore", () => {
  it("hands the screens the array it first read while what the save tracking returns keeps the same content, even as new arrays, so the screens do not draw themselves again for nothing", () => {
    const store = saveTrackingStore(
      trackingOf(() => [{ key: "2026.openkk", kind: "olderCopy" }]),
      (tracking) => tracking.getUnreadableBooks(),
      [],
    );

    const first = store.getSnapshot();

    expect(store.getSnapshot()).toBe(first);
    expect(first).toEqual([{ key: "2026.openkk", kind: "olderCopy" }]);
  });

  it("hands over the new array once anything in it changes, a field of an item included", () => {
    let kind = "olderCopy";
    const store = saveTrackingStore(
      trackingOf(() => [{ key: "2026.openkk", kind }]),
      (tracking) => tracking.getUnreadableBooks(),
      [],
    );
    const first = store.getSnapshot();

    kind = "broken";

    expect(store.getSnapshot()).not.toBe(first);
    expect(store.getSnapshot()).toEqual([
      { key: "2026.openkk", kind: "broken" },
    ]);
  });

  it("lets the screens listen to the save tracking itself and stop listening with what it hands back", () => {
    const listeners: Array<() => void> = [];
    const stop = () => {};
    const store = saveTrackingStore(
      {
        subscribe: (listener: () => void) => {
          listeners.push(listener);
          return stop;
        },
        getUnreadableBooks: () => [],
      },
      (tracking) => tracking.getUnreadableBooks(),
      [],
    );
    const listener = () => {};

    expect(store.subscribe(listener)).toBe(stop);
    expect(listeners).toEqual([listener]);
  });

  it("hands the fallback when there is no save tracking", () => {
    const fallback: ReadonlyArray<{ key: string; kind: string }> = [];
    const store = saveTrackingStore(
      null as ReturnType<typeof trackingOf> | null,
      (tracking) => tracking.getUnreadableBooks(),
      fallback,
    );

    expect(store.getSnapshot()).toBe(fallback);
  });
});
