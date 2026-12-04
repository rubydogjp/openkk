import { describe, expect, it, vi } from "vitest";

import type {
  BookStore,
  PeriodBooks,
  PeriodBooksOptions,
} from "@rubydogjp/openkk-db-shared/memory";

import { bootOnce, createInAppBooksBoot } from "./in-app-books-boot.js";

const LOCK_NAME = "openkk-books";
const MOVED = { movedFiscalPeriodIds: ["fp-2025"] };

function fakeParts() {
  const steps: string[] = [];
  let removed: (fiscalPeriodId: string) => void = () => {};
  const store = {} as BookStore;
  const books = {} as PeriodBooks;
  const parts = {
    lock: {
      hold: vi.fn(async (name: string) => {
        steps.push(`hold ${name}`);
        return () => {};
      }),
    },
    requestPersistentStorage: vi.fn(async () => {
      steps.push("ask to keep the books");
    }),
    store,
    open: vi.fn(
      async (
        options: Pick<
          PeriodBooksOptions,
          "onFiscalPeriodRemoved" | "onSaveError"
        >,
      ) => {
        steps.push("open");
        removed = options.onFiscalPeriodRemoved;
        return books;
      },
    ),
  };
  const settings = {
    lockName: LOCK_NAME,
    moveIntoStore: vi.fn(async (into: BookStore) => {
      steps.push(into === store ? "move into the store" : "move elsewhere");
      return MOVED;
    }),
  };
  return {
    parts,
    settings,
    steps,
    books,
    removeFiscalPeriod: (id: string) => removed(id),
  };
}

describe("opening the books kept in the browser", () => {
  it("holds the lock, asks to keep the books, moves the previous version's data into the store and only then opens the books", async () => {
    const { parts, settings, steps, books } = fakeParts();

    const opened = await createInAppBooksBoot(parts).openInOrder(
      settings,
      () => {},
    );

    expect(steps).toEqual([
      `hold ${LOCK_NAME}`,
      "ask to keep the books",
      "move into the store",
      "open",
    ]);
    expect(opened.books).toBe(books);
    expect(opened.moved).toBe(MOVED);
  });

  it("holds the lock once for the page, and holds it again after holding it failed", async () => {
    const { parts, settings } = fakeParts();
    const boot = createInAppBooksBoot(parts);
    parts.lock.hold.mockRejectedValueOnce(new Error("no locks here"));

    await expect(boot.openInOrder(settings, () => {})).rejects.toThrow(
      "no locks here",
    );
    await boot.openInOrder(settings, () => {});
    await boot.openInOrder(settings, () => {});

    expect(parts.lock.hold).toHaveBeenCalledTimes(2);
  });

  it("hands on the removals of fiscal periods that came before anyone followed them, then the later ones", async () => {
    const { parts, settings, removeFiscalPeriod } = fakeParts();
    const opened = await createInAppBooksBoot(parts).openInOrder(
      settings,
      () => {},
    );
    const followed: string[] = [];

    removeFiscalPeriod("fp-2024");
    opened.followFiscalPeriodRemovals((id) => followed.push(id));
    removeFiscalPeriod("fp-2025");

    expect(followed).toEqual(["fp-2024", "fp-2025"]);
  });
});

describe("bootOnce", () => {
  it("starts once and gives every later caller the same result", async () => {
    const start = vi.fn(async () => "dependencies");
    const boot = bootOnce(start);

    const first = boot(() => {});
    const second = boot(() => {});

    expect(second).toBe(first);
    await expect(first).resolves.toBe("dependencies");
    expect(start).toHaveBeenCalledOnce();
  });

  it("tells the latest caller that another tab holds the books, also when it was told before that caller came", async () => {
    let tellWaiting: () => void = () => {};
    const boot = bootOnce(
      (onWaitingForAnotherTab) =>
        new Promise<string>(() => {
          tellWaiting = onWaitingForAnotherTab;
        }),
    );
    const firstCaller = vi.fn();
    const laterCaller = vi.fn();

    void boot(firstCaller);
    tellWaiting();
    void boot(laterCaller);
    tellWaiting();

    expect(firstCaller).toHaveBeenCalledOnce();
    expect(laterCaller).toHaveBeenCalledTimes(2);
  });

  it("starts again after a start that failed", async () => {
    const start = vi
      .fn<(onWaitingForAnotherTab: () => void) => Promise<string>>()
      .mockRejectedValueOnce(new Error("the books could not be opened"))
      .mockResolvedValueOnce("dependencies");
    const boot = bootOnce(start);

    await expect(boot(() => {})).rejects.toThrow(
      "the books could not be opened",
    );
    await expect(boot(() => {})).resolves.toBe("dependencies");
    expect(start).toHaveBeenCalledTimes(2);
  });
});
