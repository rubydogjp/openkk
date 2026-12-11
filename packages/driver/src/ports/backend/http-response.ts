import {
  MAINTENANCE_MODE_ERROR_CODE,
  OPENKK_HTTP_ENDPOINTS,
  type OpenkkApiErrorResponse,
  type OpenkkHttpEndpointKey,
  type OpenkkHttpEndpointSpecs,
} from "./types.js";
import { fillLegacyResponseFields } from "./legacy/legacy-response-fields.js";
import { isValidSuccessBody } from "./success-response-validation.js";

export type OpenkkHttpResponse = {
  status: number;
  body: unknown;
};

export function resolveOpenkkHttpResponse<Key extends OpenkkHttpEndpointKey>(
  key: Key,
  response: OpenkkHttpResponse,
): OpenkkHttpEndpointSpecs[Key]["response"] {
  const endpoint = OPENKK_HTTP_ENDPOINTS[key];
  if (response.status === endpoint.successStatus) {
    if (!isValidSuccessBody(key, response.body)) {
      throw {
        messageForDeveloper: `${key} returned a malformed success response`,
        messageForUser:
          "サーバーの応答を読み取れませんでした。少し待ってからもう一度試してください。",
        originalMessage: stringifyUnknown(response.body),
        statusCode: response.status,
        code: null,
      } satisfies OpenkkApiErrorResponse;
    }
    return fillLegacyResponseFields(
      key,
      response.body,
    ) as OpenkkHttpEndpointSpecs[Key]["response"];
  }

  if (isHttpErrorStatus(response.status)) {
    if (isOpenkkApiErrorResponse(response.body)) {
      throw {
        ...response.body,
        statusCode: response.status,
      } satisfies OpenkkApiErrorResponse;
    }
    throw {
      messageForDeveloper: `${key} returned HTTP ${response.status} without OpenkkApiErrorResponse`,
      messageForUser:
        response.status >= 500
          ? "サーバー処理でエラーが発生しました"
          : "サーバーで処理できませんでした。少し待ってからもう一度試してください。",
      originalMessage: stringifyUnknown(response.body),
      statusCode: response.status,
      code: null,
    } satisfies OpenkkApiErrorResponse;
  }

  throw {
    messageForDeveloper: `${key} expected HTTP ${endpoint.successStatus} but received ${response.status}`,
    messageForUser:
      "サーバーの応答を読み取れませんでした。少し待ってからもう一度試してください。",
    originalMessage: stringifyUnknown(response.body),
    statusCode: Number.isInteger(response.status) ? response.status : null,
    code: null,
  } satisfies OpenkkApiErrorResponse;
}

export function openkkHttpTransportError(
  error: unknown,
): OpenkkApiErrorResponse {
  if (isOpenkkApiErrorResponse(error)) return error;
  return {
    messageForDeveloper:
      "OpenKK HTTP transport failed before receiving a response",
    messageForUser: "サーバーに接続できませんでした",
    originalMessage: stringifyUnknown(error),
    statusCode: null,
    code: null,
  };
}

export function isOpenkkApiErrorResponse(
  value: unknown,
): value is OpenkkApiErrorResponse {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.messageForDeveloper === "string" &&
    typeof candidate.messageForUser === "string" &&
    (typeof candidate.originalMessage === "string" ||
      candidate.originalMessage === null) &&
    (candidate.statusCode === null || isHttpStatus(candidate.statusCode)) &&
    (candidate.code === null || typeof candidate.code === "string")
  );
}

export function isMaintenanceModeError(error: unknown): boolean {
  if (typeof error !== "object" || error == null) return false;
  return (
    (error as Record<string, unknown>).code === MAINTENANCE_MODE_ERROR_CODE
  );
}

function isHttpErrorStatus(status: number): boolean {
  return Number.isInteger(status) && status >= 400 && status <= 599;
}

function isHttpStatus(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 100 &&
    value <= 599
  );
}

function stringifyUnknown(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    return value.length === 0 ? null : truncateSummary(value);
  }
  if (value instanceof Error) {
    return truncateSummary(value.message || value.toString());
  }
  try {
    const serialized = JSON.stringify(toBoundedSummaryValue(value));
    return serialized === undefined ? null : truncateSummary(serialized);
  } catch {
    try {
      return truncateSummary(String(value));
    } catch {
      return "[unserializable response body]";
    }
  }
}

const MAX_SUMMARY_STRING_LENGTH = 500;
const MAX_SUMMARY_COLLECTION_SIZE = 20;
const MAX_SUMMARY_DEPTH = 4;
const MAX_SUMMARY_NODES = 100;
const MAX_RESPONSE_SUMMARY_LENGTH = 2_000;

function toBoundedSummaryValue(value: unknown): unknown {
  const seen = new WeakSet<object>();
  let remainingNodes = MAX_SUMMARY_NODES;
  const visit = (current: unknown, depth: number): unknown => {
    if (typeof current === "string") {
      return current.length <= MAX_SUMMARY_STRING_LENGTH
        ? current
        : `${current.slice(0, MAX_SUMMARY_STRING_LENGTH)}…`;
    }
    if (
      current == null ||
      typeof current === "number" ||
      typeof current === "boolean"
    ) {
      return current;
    }
    if (typeof current !== "object") return String(current);
    if (seen.has(current)) return "[circular]";
    if (depth >= MAX_SUMMARY_DEPTH || remainingNodes <= 0) return "[truncated]";
    seen.add(current);
    remainingNodes -= 1;
    if (Array.isArray(current)) {
      const result = current
        .slice(0, MAX_SUMMARY_COLLECTION_SIZE)
        .map((item) => visit(item, depth + 1));
      if (current.length > MAX_SUMMARY_COLLECTION_SIZE) {
        result.push(
          `[${current.length - MAX_SUMMARY_COLLECTION_SIZE} more items]`,
        );
      }
      return result;
    }
    const result: Record<string, unknown> = {};
    const keys = Object.keys(current);
    for (const key of keys.slice(0, MAX_SUMMARY_COLLECTION_SIZE)) {
      result[key] = visit((current as Record<string, unknown>)[key], depth + 1);
    }
    if (keys.length > MAX_SUMMARY_COLLECTION_SIZE) {
      result["…"] = `${keys.length - MAX_SUMMARY_COLLECTION_SIZE} more keys`;
    }
    return result;
  };
  return visit(value, 0);
}

function truncateSummary(value: string): string {
  return value.length <= MAX_RESPONSE_SUMMARY_LENGTH
    ? value
    : `${value.slice(0, MAX_RESPONSE_SUMMARY_LENGTH)}…`;
}
