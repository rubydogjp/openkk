import { describe, it } from "vitest";

import { createOpenkkBackendApi } from "@rubydogjp/openkk-backend-api";
import type { OpenkkBackendPort } from "@rubydogjp/openkk-driver";
import {
  BACKEND_CONTRACT_CASES,
  PURGED_PERIOD_CONTRACT_CASES,
  PURGED_PERIOD_RANGE,
} from "@rubydogjp/openkk-driver/backend-contract";
import {
  createMemoryDb,
  type MemoryDb,
} from "@rubydogjp/openkk-db-shared/memory";

import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "./index.js";

const CONTRACT_USER_ID = "contract-user";

async function embeddedBackendOn(db: MemoryDb["db"]) {
  return createOpenkkEmbeddedBackendAdapter(
    createOpenkkBackendApi(db, { userId: CONTRACT_USER_ID }),
    reportUnexpectedFailureToConsole,
  );
}

async function openWithPurgedPeriod() {
  const scratch = await createMemoryDb(null);
  const created = await (
    await embeddedBackendOn(scratch.db)
  ).fiscalPeriods.create(PURGED_PERIOD_RANGE);
  const record = await scratch.db.fiscalPeriods.getById(created.id);
  scratch.close();
  if (record == null) throw new Error("the scratch period was not stored");
  const adapter = await createMemoryDb({
    fiscalPeriods: [
      {
        ...record,
        phase: "post_closing",
        openingBalancesCompleted: true,
        documentsReceivedCompleted: true,
        archiveStatus: "purged",
      },
    ],
    entries: [],
    fixedAssets: [],
  });
  return {
    backend: await embeddedBackendOn(adapter.db),
    purgedPeriodId: created.id,
    close: async () => adapter.close(),
  };
}

function inAnotherOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(inAnotherOrder);
  if (value == null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, inner]) => [
        key,
        key === "balanceLines" && Array.isArray(inner)
          ? inner.map(inAnotherOrder).reverse()
          : inAnotherOrder(inner),
      ])
      .reverse(),
  );
}

function answeringInAnotherOrder(
  backend: OpenkkBackendPort,
): OpenkkBackendPort {
  return Object.fromEntries(
    Object.entries(backend).map(([space, methods]) => [
      space,
      Object.fromEntries(
        Object.entries(methods as Record<string, unknown>).map(
          ([name, method]) => [
            name,
            async (...args: unknown[]) =>
              inAnotherOrder(
                await (method as (...args: unknown[]) => Promise<unknown>)(
                  ...args,
                ),
              ),
          ],
        ),
      ),
    ]),
  ) as unknown as OpenkkBackendPort;
}

describe("backend port contract over the embedded backend", () => {
  it.each(BACKEND_CONTRACT_CASES)("$name", async (contractCase) => {
    await contractCase.run(async () => ({
      backend: await embeddedBackendOn((await createMemoryDb(null)).db),
      close: async () => {},
    }));
  });

  it.each(PURGED_PERIOD_CONTRACT_CASES)("$name", async (contractCase) => {
    await contractCase.run(openWithPurgedPeriod);
  });
});

describe("backend port contract over a backend that writes JSON keys and opening rows in another order", () => {
  it.each(BACKEND_CONTRACT_CASES)("$name", async (contractCase) => {
    await contractCase.run(async () => ({
      backend: answeringInAnotherOrder(
        await embeddedBackendOn((await createMemoryDb(null)).db),
      ),
      close: async () => {},
    }));
  });
});
