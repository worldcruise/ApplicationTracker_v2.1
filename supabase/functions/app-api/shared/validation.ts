import { ApiError, unavailable } from "./errors.ts";

export function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function exact(value: unknown, fields: string): value is Record<string, unknown> {
  const keys = fields.split(" ");
  return isObject(value) && Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k));
}

export function text(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\0");
}

export function present(value: unknown): value is string {
  return text(value) && !!value.trim();
}

// The confirmation function uses UTC, while table reads may use a session
// offset. Keep PostgreSQL fractional precision across both representations.
export function utc(value: unknown): string {
  if (!text(value)) unavailable();
  const parts = value.match(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/);
  if (!parts || !Number.isFinite(Date.parse(value))) unavailable();
  return new Date(value).toISOString().slice(0, 19) + (parts[1] ?? "") + "Z";
}

export async function readJson(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiError(400, "INVALID_JSON", "A JSON request body is required.");
  }
  try {
    return await request.json();
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Malformed JSON request.");
  }
}

export function apiPath(url: string): string {
  return new URL(url).pathname.replace(/^(?:\/functions\/v1)?\/app-api(?=\/|$)/, "");
}

// Prevent URL's automatic repairs from turning malformed input into a valid snapshot.
export function validJobUrl(value: unknown): boolean {
  if (typeof value !== "string" || !/^https?:\/\/[^/?#]/i.test(value)) return false;
  if (/[\s\\\p{Cc}<>"]|%(?![0-9a-f]{2})/iu.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || (url.protocol !== "https:" && url.protocol !== "http:")) return false;
    // The URL parser validates bracketed IPv6 and converts IDNs to ASCII.
    if (url.hostname.startsWith("[")) return true;
    const host = url.hostname.replace(/\.$/, "");
    return host.length <= 253 &&
      host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  } catch {
    return false;
  }
}
