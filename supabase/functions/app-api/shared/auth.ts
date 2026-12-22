import { ApiError, unavailable } from "./errors.ts";

export function bearerToken(request: Request): string | undefined {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function verifyCandidate(token: string, supabaseUrl: string, anonKey: string) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) return null;

  // Supabase Auth verifies this exact bearer token before we read its session claim.
  const response = await fetch(new URL("/auth/v1/user", supabaseUrl), {
    headers: { apikey: anonKey, Authorization: "Bearer " + token },
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  }).catch(unavailable);
  if (!response.ok) {
    await response.body?.cancel();
    if ([400, 401, 403].includes(response.status)) return null;
    unavailable();
  }
  const user = await response.json().catch(unavailable);
  if (typeof user?.id !== "string" || !uuid.test(user.id)) unavailable();

  try {
    const encoded = parts[1].replaceAll("-", "+").replaceAll("_", "/");
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes));
    if (
      claims?.sub !== user.id || claims.role !== "authenticated" ||
      !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 ||
      typeof claims.session_id !== "string" || !uuid.test(claims.session_id)
    ) return null;
    return { userId: user.id, sessionId: claims.session_id };
  } catch {
    return null;
  }
}

export async function authenticate(token: string) {
  const baseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!baseUrl || !anonKey) unavailable();
  const candidate = await verifyCandidate(token, baseUrl, anonKey);
  if (!candidate) throw new ApiError(401, "UNAUTHORIZED", "Invalid access token.");
  return { ...candidate, token, baseUrl, anonKey };
}

export type VerifiedContext = Awaited<ReturnType<typeof authenticate>>;
