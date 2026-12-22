import { json } from "./response.ts";

// Only static API errors cross the boundary. Upstream exceptions may contain PII.
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function failure(
  requestId: string,
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
): Response {
  return json({ ok: false, requestId, error: { code, message, retryable: status === 503 } }, status, headers);
}

export function forbidden(): never {
  throw new ApiError(403, "FORBIDDEN", "An approved candidate and active session are required.");
}

export function unavailable(): never {
  throw new ApiError(503, "SERVICE_UNAVAILABLE", "The service is temporarily unavailable.");
}

export function errorResponse(requestId: string, error: unknown): Response {
  if (error instanceof ApiError) {
    return failure(requestId, error.status, error.code, error.message);
  }
  return failure(requestId, 500, "INTERNAL_ERROR", "The request could not be completed.");
}
