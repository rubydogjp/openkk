import { describe, expect, it } from "vitest";
import { createOpenkkBackendApi } from "../packages/backend-api/src/index.js";
import type { EntryUpsertInput } from "../packages/backend-api/src/contract.js";
import { createMemoryDb } from "../packages/db-shared/src/memory/index.js";
import { MAX_ENTRY_IMPORT_ITEMS } from "../packages/engine/src/index.js";

const PERIOD = {
  name: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
};

function entryOf(
  description: string,
  localId: string | null,
): EntryUpsertInput {
  const line = (side: "debit" | "credit", bookAccountId: string) => ({
    side,
    bookAccountId,
    amount: 100,
    partnerName: "",
    taxCategoryId: "tax_out_of_scope",
    businessCategoryId: "biz_none",
  });
  return {
    date: "2026-03-01",
    description,
    localId,
    businessRate: 1,
    lines: [line("debit", "acct_cash"), line("credit", "acct_sales")],
  };
}

async function backendWithPeriod(started: boolean) {
  const backend = createOpenkkBackendApi((await createMemoryDb(null)).db, {
    userId: "user-1",
  });
  const period = await backend.fiscalPeriods.create(PERIOD);
  if (started) await backend.fiscalPeriods.start(period.id);
  return { backend, period };
}

const rejectionOf = async (operation: Promise<unknown>) =>
  operation.then(
    () => null,
    (error: { statusCode: number | null }) => error.statusCode,
  );

describe("entries.applyChanges in the backend API", () => {
  it("refuses malformed changes with 400, not a crash", async () => {
    const { backend, period } = await backendWithPeriod(true);
    const apply = (changes: unknown) =>
      rejectionOf(
        backend.entries.applyChanges(
          period.id,
          changes as Parameters<typeof backend.entries.applyChanges>[1],
        ),
      );

    expect(await apply(null)).toBe(400);
    expect(await apply({ updates: [null], creates: [], removeIds: [] })).toBe(
      400,
    );
    expect(
      await apply({ updates: [{ id: "x" }], creates: [], removeIds: [] }),
    ).toBe(400);
    expect(await apply({ updates: [], creates: [], removeIds: [""] })).toBe(
      400,
    );
  });

  it("refuses the same entry named twice", async () => {
    const { backend, period } = await backendWithPeriod(true);
    const entry = await backend.entries.create(period.id, entryOf("a", "1"));

    expect(
      await rejectionOf(
        backend.entries.applyChanges(period.id, {
          updates: [{ id: entry.id, input: entryOf("b", "1") }],
          creates: [],
          removeIds: [entry.id],
        }),
      ),
    ).toBe(400);
    expect(
      await rejectionOf(
        backend.entries.applyChanges(period.id, {
          updates: [],
          creates: [],
          removeIds: [entry.id, entry.id],
        }),
      ),
    ).toBe(400);
  });

  it("answers 404 for an entry of another period and changes nothing", async () => {
    const { backend, period } = await backendWithPeriod(true);
    const other = await backend.fiscalPeriods.create({
      name: "2027年分",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
    await backend.fiscalPeriods.start(other.id);
    const elsewhere = await backend.entries.create(other.id, {
      ...entryOf("よその期間", "1"),
      date: "2027-03-01",
    });
    const mine = await backend.entries.create(period.id, entryOf("mine", "1"));

    expect(
      await rejectionOf(
        backend.entries.applyChanges(period.id, {
          updates: [],
          creates: [],
          removeIds: [mine.id, elsewhere.id],
        }),
      ),
    ).toBe(404);
    expect(
      (await backend.entries.getAll(period.id)).map((entry) => entry.id),
    ).toEqual([mine.id]);
  });

  it("adds to a period not yet started only when nothing is changed or removed", async () => {
    const { backend, period } = await backendWithPeriod(false);

    await backend.entries.applyChanges(period.id, {
      updates: [],
      creates: [entryOf("開始前に足す", "1")],
      removeIds: [],
    });
    const [added] = await backend.entries.getAll(period.id);

    expect(added?.description).toBe("開始前に足す");
    expect(
      await rejectionOf(
        backend.entries.applyChanges(period.id, {
          updates: [],
          creates: [],
          removeIds: [added!.id],
        }),
      ),
    ).toBe(409);
    expect(
      await rejectionOf(
        backend.entries.applyChanges(period.id, {
          updates: [{ id: added!.id, input: entryOf("開始前に直す", "1") }],
          creates: [],
          removeIds: [],
        }),
      ),
    ).toBe(409);
    expect(
      (await backend.entries.getAll(period.id)).map(
        ({ description }) => description,
      ),
    ).toEqual(["開始前に足す"]);
  });

  it("limits only the entries it adds, so a large file can still change every entry", async () => {
    const { backend, period } = await backendWithPeriod(true);
    const creates = Array.from({ length: MAX_ENTRY_IMPORT_ITEMS + 1 }, () =>
      entryOf("足す", null),
    );

    const refusal = await backend.entries
      .applyChanges(period.id, { updates: [], creates, removeIds: [] })
      .then(
        () => null,
        (error: { messageForUser: string }) => error.messageForUser,
      );

    expect(refusal).toContain("足す行を減らして");
    expect(refusal).not.toContain("分割");

    const missingIds = Array.from(
      { length: MAX_ENTRY_IMPORT_ITEMS + 1 },
      (_, index) => `missing-${index}`,
    );
    expect(
      await rejectionOf(
        backend.entries.applyChanges(period.id, {
          updates: [],
          creates: [],
          removeIds: missingIds,
        }),
      ),
    ).toBe(404);
    expect(
      await rejectionOf(
        backend.entries.applyChanges(period.id, {
          updates: missingIds.map((id) => ({
            id,
            input: entryOf("直す", null),
          })),
          creates: [],
          removeIds: [],
        }),
      ),
    ).toBe(404);
  });
});
