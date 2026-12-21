import { applicationRoutes } from "./routes/applications.ts";
import { identityRoutes } from "./routes/identity.ts";
import { profileRoutes } from "./routes/profile.ts";
import { bearerToken } from "./shared/auth.ts";
import { failure } from "./shared/errors.ts";
import { apiPath } from "./shared/validation.ts";

const routes = [...identityRoutes, ...profileRoutes, ...applicationRoutes];

export function handleRequest(request: Request): Response | Promise<Response> {
  const requestId = crypto.randomUUID();
  const path = apiPath(request.url);
  const matching = routes.filter((route) => route.path.test(path));

  if (!matching.length) {
    return failure(requestId, 404, "NOT_FOUND", "Unknown API route.");
  }

  const token = bearerToken(request);
  if (!token) {
    return failure(requestId, 401, "UNAUTHORIZED", "A bearer access token is required.");
  }

  const route = matching.find((candidate) => candidate.method === request.method);
  if (!route) {
    const allowed = matching.map((candidate) => candidate.method).join(", ");
    return failure(requestId, 405, "METHOD_NOT_ALLOWED", "Unsupported HTTP method.", { Allow: allowed });
  }

  return route.handle(requestId, request, token);
}

if (import.meta.main) Deno.serve(handleRequest);
