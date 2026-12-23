
export type LocalErrorCode =
  | "ACCESS_DENIED"
  | "BAD_HISTORY"
  | "FAILED"
  | "FORBIDDEN"
  | "HISTORY_FAILED"
  | "INVALID_ENDPOINT"
  | "NOT_FOUND"
  | "NOT_IMPLEMENTED"
  | "OFFLINE"
  | "UNAUTHORIZED";

/**
 * Standardized error for expected application and local API failures.
 * The code is safe to inspect programmatically.
 */
export class LocalError extends Error {
  readonly code: LocalErrorCode;

  constructor(code: LocalErrorCode) {
    super(code);
    this.name = "LocalError";
    this.code = code;
  }
}

/**
 * Throws a LocalError when a required condition is false.
 * Also informs TypeScript that the condition holds after this call.
 */
export function ensure(
  condition: unknown,
  code: LocalErrorCode,
): asserts condition {
  if (!condition) {
    throw new LocalError(code);
  }
}
