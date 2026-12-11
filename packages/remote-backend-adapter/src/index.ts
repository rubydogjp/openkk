import {
  createOpenkkBackendPortOverEndpoints,
  OPENKK_HTTP_ENDPOINTS,
  openkkHttpTransportError,
  resolveOpenkkHttpResponse,
  type OpenkkBackendPort,
  type OpenkkHttpEndpointKey,
  type OpenkkHttpEndpointSpecs,
  type OpenkkHttpMethod,
  type OpenkkHttpResponse,
} from "@rubydogjp/openkk-driver";

export type RemoteBackendRequest = {
  method: OpenkkHttpMethod;
  path: string;
  body: unknown;
  requiresSession: boolean;
};

export type RemoteBackendTransport = (
  request: RemoteBackendRequest,
) => Promise<OpenkkHttpResponse>;

const ENDPOINTS_WITHOUT_SESSION: ReadonlySet<OpenkkHttpEndpointKey> = new Set([
  "authStartSession",
  "authCompleteSession",
  "authRedeemCompletionCode",
  "authSignOut",
]);

const FIELDS_SENT_AS_THE_BODY: ReadonlySet<string> = new Set([
  "input",
  "changes",
]);

const METHODS_WITHOUT_BODY: ReadonlySet<OpenkkHttpMethod> = new Set([
  "GET",
  "DELETE",
]);

const PATH_PARAMETER = /\{([^}]+)\}/g;

export function createRemoteBackendAdapter(
  transport: RemoteBackendTransport,
): OpenkkBackendPort {
  return createOpenkkBackendPortOverEndpoints(async (key, request) => {
    let response: OpenkkHttpResponse;
    try {
      response = await transport(remoteBackendRequestOf(key, request));
    } catch (error) {
      throw openkkHttpTransportError(error);
    }
    return resolveOpenkkHttpResponse(key, response);
  });
}

export function remoteBackendRequestOf<Key extends OpenkkHttpEndpointKey>(
  key: Key,
  request: OpenkkHttpEndpointSpecs[Key]["request"],
): RemoteBackendRequest {
  const endpoint = OPENKK_HTTP_ENDPOINTS[key];
  const values: Record<string, unknown> = request;
  const inPath = new Set<string>();
  const path = endpoint.path.replace(PATH_PARAMETER, (_, name: string) => {
    inPath.add(name);
    return encodeURIComponent(String(values[name]));
  });
  const fields = Object.entries(values).filter(([name]) => !inPath.has(name));
  return {
    method: endpoint.method,
    path,
    body: bodyOf(endpoint.method, fields),
    requiresSession: !ENDPOINTS_WITHOUT_SESSION.has(key),
  };
}

function bodyOf(
  method: OpenkkHttpMethod,
  fields: Array<[string, unknown]>,
): unknown {
  if (METHODS_WITHOUT_BODY.has(method) || fields.length === 0) return null;
  const [onlyField] = fields;
  if (fields.length === 1 && FIELDS_SENT_AS_THE_BODY.has(onlyField![0])) {
    return onlyField![1];
  }
  return Object.fromEntries(fields);
}
