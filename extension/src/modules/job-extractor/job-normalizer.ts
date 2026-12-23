/**
 * Validates an external web URL.
 *
 * Mirrors the backend:
 * supabase/functions/app-api/shared/validation.ts
 *
 * Accepts HTTP and HTTPS URLs only.
 * Rejects malformed URLs, invalid hosts, credentials,
 * unsafe characters and malformed percent escapes.
 */
export function webUrl(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^https?:\/\/[^/?#]/i.test(value)
  ) {
    return false;
  }

  if (/[\s\\\p{Cc}<>"]|%(?![0-9a-f]{2})/iu.test(value)) {
    return false;
  }

  try {
    const url = new URL(value);

    if (
      url.username ||
      url.password ||
      (url.protocol !== "https:" && url.protocol !== "http:")
    ) {
      return false;
    }

    // The URL parser validates bracketed IPv6 addresses
    // and converts internationalized domains to ASCII.
    if (url.hostname.startsWith("[")) {
      return true;
    }

    const host = url.hostname.replace(/\.$/, "");

    return (
      host.length <= 253 &&
      host.split(".").every((label) =>
        /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
      )
    );
  } catch {
    return false;
  }
}
