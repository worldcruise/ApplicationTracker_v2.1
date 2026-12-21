export function apiPath(url: string): string {
  return new URL(url).pathname.replace(/^(?:\/functions\/v1)?\/app-api(?=\/|$)/, "");
}
