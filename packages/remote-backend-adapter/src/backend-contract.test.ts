import { describe, it } from "vitest";

import {
  createOpenkkBackendApi,
  type OpenkkBackendApi,
} from "@rubydogjp/openkk-backend-api";
import {
  OPENKK_HTTP_ENDPOINTS,
  type OpenkkHttpEndpointKey,
  type OpenkkHttpResponse,
} from "@rubydogjp/openkk-driver";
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
  reportUnexpectedFailureToConsole,
  respondToOpenkkEndpoint,
} from "@rubydogjp/openkk-embedded-backend-adapter";

import {
  createRemoteBackendAdapter,
  type RemoteBackendRequest,
  type RemoteBackendTransport,
} from "./index.js";

const CONTRACT_USER_ID = "contract-user";

const REQUEST_FIELD_OF_THE_BODY: Partial<
  Record<OpenkkHttpEndpointKey, string>
> = {
  entryCreate: "input",
  entryUpdate: "input",
  entryApplyChanges: "changes",
  fiscalPeriodCreate: "input",
  fiscalPeriodNextCreate: "input",
  fiscalPeriodCarryoverApply: "input",
  fiscalPeriodCarryoverFromArchiveApply: "input",
  fiscalPeriodImportArchived: "input",
  fiscalPeriodPatch: "input",
  fixedAssetCreate: "input",
  fixedAssetPatch: "input",
};

const ROUTES = (Object.keys(OPENKK_HTTP_ENDPOINTS) as OpenkkHttpEndpointKey[])
  .map((key) => {
    const { method, path } = OPENKK_HTTP_ENDPOINTS[key];
    const parameters = [...path.matchAll(/\{([^}]+)\}/g)].map(
      (match) => match[1]!,
    );
    const pattern = new RegExp(`^${path.replace(/\{[^}]+\}/g, "([^/]+)")}$`);
    return { key, method, pattern, parameters };
  })
  .sort((a, b) => a.parameters.length - b.parameters.length);

function overTheWire(value: unknown): unknown {
  return value == null ? null : JSON.parse(JSON.stringify(value));
}

function httpServerOver(backendApi: OpenkkBackendApi): RemoteBackendTransport {
  return async (request: RemoteBackendRequest): Promise<OpenkkHttpResponse> => {
    for (const route of ROUTES) {
      const matched =
        route.method === request.method && route.pattern.exec(request.path);
      if (!matched) continue;
      const fromPath = Object.fromEntries(
        route.parameters.map((name, index) => [
          name,
          decodeURIComponent(matched[index + 1]!),
        ]),
      );
      const body = overTheWire(request.body);
      const field = REQUEST_FIELD_OF_THE_BODY[route.key];
      const response = await respondToOpenkkEndpoint(
        backendApi,
        route.key,
        {
          ...fromPath,
          ...(field == null ? (body as object | null) : { [field]: body }),
        } as never,
        reportUnexpectedFailureToConsole,
      );
      return { status: response.status, body: overTheWire(response.body) };
    }
    return { status: 404, body: null };
  };
}

function remoteBackendOn(db: MemoryDb["db"]) {
  return createRemoteBackendAdapter(
    httpServerOver(createOpenkkBackendApi(db, { userId: CONTRACT_USER_ID })),
  );
}

async function openWithPurgedPeriod() {
  const scratch = await createMemoryDb(null);
  const created = await remoteBackendOn(scratch.db).fiscalPeriods.create(
    PURGED_PERIOD_RANGE,
  );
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
    backend: remoteBackendOn(adapter.db),
    purgedPeriodId: created.id,
    close: async () => adapter.close(),
  };
}

describe("backend port contract over HTTP requests to a backend in another process", () => {
  it.each(BACKEND_CONTRACT_CASES)("$name", async (contractCase) => {
    await contractCase.run(async () => ({
      backend: remoteBackendOn((await createMemoryDb(null)).db),
      close: async () => {},
    }));
  });

  it.each(PURGED_PERIOD_CONTRACT_CASES)("$name", async (contractCase) => {
    await contractCase.run(openWithPurgedPeriod);
  });
});
