import { describe, expect, it } from "vitest";

import { createBookSaver } from "./book-saver.js";

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("createBookSaver", () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8])(
    "writes a change made %i microtasks after the previous write ended",
    async (microtasks) => {
      let version = 0;
      const written: number[] = [];
      const writesInFlight: Array<() => void> = [];
      const saver = createBookSaver({
        exportBytes: async () => new Uint8Array([version]),
        write: (bytes) =>
          new Promise<void>((resolve) => {
            writesInFlight.push(() => {
              written.push(bytes[0]!);
              resolve();
            });
          }),
        onStatusChange: () => {},
        onError: () => {},
      });

      version = 1;
      saver.markChanged();
      await settle();
      writesInFlight.shift()!();
      for (let hop = 0; hop < microtasks; hop += 1) await null;
      version = 2;
      saver.markChanged();
      await settle();

      expect(writesInFlight).toHaveLength(1);
      expect(saver.status()).toBe("saving");
      writesInFlight.shift()!();
      await settle();
      expect(written).toEqual([1, 2]);
      expect(saver.status()).toBe("saved");
    },
  );
});
