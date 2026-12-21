// Checks header syntax. The Supabase gateway verifies the token on deployed requests.
export function bearerToken(request: Request): string | undefined {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
}
