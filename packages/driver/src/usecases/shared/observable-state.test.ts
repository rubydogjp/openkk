import { describe, expect, it, vi } from "vitest";

import { createWritableState, deriveState } from "./observable-state.js";

describe("createWritableState", () => {
  it("keeps the change and tells the other listeners when one listener throws, and reports the error afterwards", () => {
    const later: (() => void)[] = [];
    const queue = vi
      .spyOn(globalThis, "queueMicrotask")
      .mockImplementation((callback) => {
        later.push(callback);
      });
    const state = createWritableState(1);
    const heard = vi.fn();
    state.subscribe(() => {
      throw new Error("the screen broke");
    });
    state.subscribe(heard);

    try {
      expect(() => state.setState(2)).not.toThrow();
    } finally {
      queue.mockRestore();
    }

    expect(state.getState()).toBe(2);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(later).toHaveLength(1);
    expect(() => later[0]!()).toThrow("the screen broke");
  });

  it("notifies listeners once per changed value", () => {
    const state = createWritableState(1);
    const seen: number[] = [];
    state.subscribe(() => seen.push(state.getState()));

    state.setState(2);
    state.setState(2);
    state.setState(3);

    expect(seen).toEqual([2, 3]);
  });

  it("stops notifying after unsubscribe", () => {
    const state = createWritableState("a");
    const seen: string[] = [];
    const unsubscribe = state.subscribe(() => seen.push(state.getState()));

    state.setState("b");
    unsubscribe();
    state.setState("c");

    expect(seen).toEqual(["b"]);
  });

  it("lets a listener unsubscribe a later one while notifying, which still hears the change in progress but not the next", () => {
    const state = createWritableState(0);
    const seen: string[] = [];
    let unsubscribeLater = () => {};
    state.subscribe(() => {
      seen.push("earlier");
      unsubscribeLater();
    });
    unsubscribeLater = state.subscribe(() => seen.push("later"));

    state.setState(1);
    state.setState(2);

    expect(seen).toEqual(["earlier", "later", "earlier"]);
  });
});

describe("deriveState", () => {
  it("keeps the derived value until the source changes", () => {
    const source = createWritableState({ count: 1 });
    const derived = deriveState(source, (value) => ({
      doubled: value.count * 2,
    }));

    const first = derived.getState();
    expect(derived.getState()).toBe(first);

    source.setState({ count: 2 });
    expect(derived.getState()).toEqual({ doubled: 4 });
    expect(derived.getState()).not.toBe(first);
  });

  it("notifies through the source", () => {
    const source = createWritableState(1);
    const derived = deriveState(source, (value) => value + 1);
    const seen: number[] = [];
    derived.subscribe(() => seen.push(derived.getState()));

    source.setState(5);

    expect(seen).toEqual([6]);
  });
});
