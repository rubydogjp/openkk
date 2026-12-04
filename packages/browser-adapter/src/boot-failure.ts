export type BrowserBootFailure =
  "storage_blocked_in_this_window" | "insecure_address";

const SECURITY_ERROR_NAME = "SecurityError";

export function browserBootFailureOf(
  error: unknown,
  secureContext: boolean,
): BrowserBootFailure | null {
  if (!secureContext) return "insecure_address";
  return errorsWithin(error).some(isSecurityError)
    ? "storage_blocked_in_this_window"
    : null;
}

function errorsWithin(error: unknown): unknown[] {
  const found: unknown[] = [];
  const pending = [error];
  while (pending.length > 0) {
    const next = pending.shift();
    if (next == null || found.includes(next)) continue;
    found.push(next);
    if (typeof next !== "object") continue;
    if ("cause" in next) pending.push(next.cause);
    if ("errors" in next && Array.isArray(next.errors)) {
      pending.push(...next.errors);
    }
  }
  return found;
}

function isSecurityError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === SECURITY_ERROR_NAME
  );
}
