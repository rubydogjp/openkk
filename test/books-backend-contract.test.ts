import { describe, it } from "vitest";

import { createOpenkkBackendApi } from "../packages/backend-api/src/index.js";
import { createBookFileBytes } from "../packages/db-shared/src/memory/index.js";
import { openPeriodBooks } from "../packages/db-shared/src/memory/index.js";
import { createMemoryBookStore } from "../packages/db-shared/test-support/books.js";
import {
  BACKEND_CONTRACT_CASES,
  PURGED_PERIOD_CONTRACT_CASES,
  PURGED_PERIOD_RANGE,
} from "../packages/driver/src/contract/backend-contract.js";
import {
  createOpenkkEmbeddedBackendAdapter,
  reportUnexpectedFailureToConsole,
} from "../packages/embedded-backend-adapter/src/index.js";
import { createMemoryDb } from "../packages/db-shared/src/memory/index.js";

const CONTRACT_USER_ID = "contract-user";

async function backendOverBooks(initialBooks: ReadonlyMap<string, Uint8Array>) {
  let nextBookNumber = 1;
  const saveErrors: unknown[] = [];
  const books = await openPeriodBooks({
    store: createMemoryBookStore(initialBooks),
    newBookName: () => `book-${nextBookNumber++}.openkk`,
    onFiscalPeriodRemoved: () => {},
    onSaveError: (error) => {
      saveErrors.push(error);
    },
  });
  return {
    backend: createOpenkkEmbeddedBackendAdapter(
      createOpenkkBackendApi(books.db, { userId: CONTRACT_USER_ID }),
      reportUnexpectedFailureToConsole,
    ),
    close: async () => {
      await books.flush();
      books.close();
      if (saveErrors.length > 0) throw saveErrors[0];
    },
  };
}

async function purgedPeriodBook() {
  const scratch = await createMemoryDb(null);
  const created = await createOpenkkEmbeddedBackendAdapter(
    createOpenkkBackendApi(scratch.db, { userId: CONTRACT_USER_ID }),
    reportUnexpectedFailureToConsole,
  ).fiscalPeriods.create(PURGED_PERIOD_RANGE);
  const record = await scratch.db.fiscalPeriods.getById(created.id);
  scratch.close();
  if (record == null) throw new Error("the scratch period was not stored");
  const bytes = await createBookFileBytes(
    {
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
    },
    null,
  );
  return {
    ...(await backendOverBooks(new Map([["purged.openkk", bytes]]))),
    purgedPeriodId: created.id,
  };
}

describe("backend port contract over one book per fiscal period", () => {
  it.each(BACKEND_CONTRACT_CASES)("$name", async (contractCase) => {
    await contractCase.run(() => backendOverBooks(new Map()));
  });

  it.each(PURGED_PERIOD_CONTRACT_CASES)("$name", async (contractCase) => {
    await contractCase.run(purgedPeriodBook);
  });
});
