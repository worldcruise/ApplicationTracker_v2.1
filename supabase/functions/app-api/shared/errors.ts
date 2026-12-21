import { json } from "./response.ts";

export function failure(
  requestId: string,
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
): Response {
  return json({ ok: false, requestId, error: { code, message, retryable: false } }, status, headers);
}

export function notImplemented(requestId: string): Response {
  return failure(requestId, 501, "NOT_IMPLEMENTED", "This endpoint is scaffolded for MVP development.");
}
