import { afterEach } from "vitest";

import { runDbPortConformance } from "../../../engine/test-support/db-port-conformance.js";
import {
  closeTestBooks,
  emptyStore,
  openTestBooks,
  seededStore,
} from "../../test-support/books.js";

afterEach(closeTestBooks);

runDbPortConformance("openPeriodBooks (one book per fiscal period)", {
  makeAdapter: async () => (await openTestBooks(emptyStore())).adapter.db,
  makeSeededAdapter: async (seed) =>
    (await openTestBooks(await seededStore(seed))).adapter.db,
  checksItsOwnSeeds: false,
});
