import { describe, expect, it } from "vitest";
import {
  FIXED_ASSET_DISPOSAL_PROCEEDS_DESTINATIONS,
  MASTER_SETS,
} from "@rubydogjp/openkk-engine";

import {
  serializeFiscalPeriodDbData,
  serializeFixedAssetDbData,
} from "./persistence-codec.js";
import { SCHEMA_VERSION } from "./schema.js";

describe("the stored shape of a book at this schema version", () => {
  it("changes only with SCHEMA_VERSION, so an app that does not know a new shape refuses the book as newer instead of misreading it", () => {
    const fiscalPeriodKeys = Object.keys(
      JSON.parse(
        serializeFiscalPeriodDbData({
          id: "fp-1",
          name: "2026年分",
          startDate: "2026-01-01",
          endDate: "2026-12-31",
          phase: "journalizing",
          archiveStatus: "active",
          archivedAt: null,
          openingBalancesCompleted: false,
          documentsReceivedCompleted: false,
          masterSetId: "jp-2026",
        }),
      ),
    );
    const fixedAssetKeys = Object.keys(
      JSON.parse(
        serializeFixedAssetDbData({
          id: "fa-1",
          fiscalPeriodId: "fp-1",
          name: "PC",
          acquisitionDate: "2026-04-01",
          acquisitionCost: 200_000,
          acquisitionPaidFrom: null,
          usefulLife: 4,
          depreciationMethod: "straight_line",
          depreciationRate: 0.25,
          openingBookValue: null,
          businessRate: 1,
          status: "active",
          disposalDate: null,
          disposalPrice: null,
          disposalProceedsTo: null,
          bookAccountId: "acct_equipment",
        }),
      ),
    );

    expect({
      schemaVersion: SCHEMA_VERSION,
      fiscalPeriodKeys,
      fixedAssetKeys,
      disposalProceedsTo: FIXED_ASSET_DISPOSAL_PROCEEDS_DESTINATIONS,
      masterSetIds: MASTER_SETS.map((masterSet) => masterSet.id),
    }).toEqual({
      schemaVersion: 7,
      fiscalPeriodKeys: [
        "id",
        "name",
        "startDate",
        "endDate",
        "phase",
        "archiveStatus",
        "archivedAt",
        "openingBalancesCompleted",
        "documentsReceivedCompleted",
        "masterSetId",
      ],
      fixedAssetKeys: [
        "id",
        "fiscalPeriodId",
        "name",
        "acquisitionDate",
        "acquisitionCost",
        "acquisitionPaidFrom",
        "usefulLife",
        "depreciationMethod",
        "depreciationRate",
        "openingBookValue",
        "businessRate",
        "status",
        "disposalDate",
        "disposalPrice",
        "disposalProceedsTo",
        "bookAccountId",
      ],
      disposalProceedsTo: ["bank", "cash", "owner", "receivable"],
      masterSetIds: ["jp-2026"],
    });
  });
});
