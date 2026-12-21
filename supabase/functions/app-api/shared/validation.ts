export function apiPath(url: string): string {
  return new URL(url).pathname.replace(/^(?:\/functions\/v1)?\/app-api(?=\/|$)/, "");
}

// Prevent URL's automatic repairs from turning malformed input into a valid snapshot.
export function validJobUrl(value: unknown): boolean {
  if (typeof value !== "string" || !/^https?:\/\/[^/?#]/i.test(value)) return false;
  if (/[\s\\\p{Cc}<>"]|%(?![0-9a-f]{2})/iu.test(value)) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    // The URL parser validates bracketed IPv6 and converts IDNs to ASCII.
    if (url.hostname.startsWith("[")) return true;
    const host = url.hostname.replace(/\.$/, "");
    return host.length <= 253 &&
      host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  } catch {
    return false;
  }
}
