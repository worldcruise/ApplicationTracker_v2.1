import { database } from "./infrastructure/database/client.ts";
import { applicationRoutes } from "./routes/applications.ts";
import { identityRoutes } from "./routes/identity.ts";
import { profileRoutes } from "./routes/profile.ts";
import { authenticate, bearerToken } from "./shared/auth.ts";
import { withCors } from "./shared/cors.ts";
import { errorResponse, failure } from "./shared/errors.ts";
import { apiPath } from "./shared/validation.ts";

const routes = [...identityRoutes, ...profileRoutes, ...applicationRoutes];

export function handleRequest(request: Request): Promise<Response> {
  const requestId = crypto.randomUUID();
  const path = apiPath(request.url);
  const matching = routes.filter((route) => route.path.test(path));
  return withCors(request, requestId, matching.map((route) => route.method), async () => {
    try {
      if (!matching.length) return failure(requestId, 404, "NOT_FOUND", "Unknown API route.");
      const token = bearerToken(request);
      if (!token) return failure(requestId, 401, "UNAUTHORIZED", "A bearer access token is required.");
      const route = matching.find((candidate) => candidate.method === request.method);
      if (!route) {
        const allowed = matching.map((candidate) => candidate.method).join(", ");
        return failure(requestId, 405, "METHOD_NOT_ALLOWED", "Unsupported HTTP method.", { Allow: allowed });
      }
      const db = database(await authenticate(token));
      const params = new URL(request.url).searchParams;
      if (params.size && !(path === "/v1/applications" && params.size === 1 && params.has("status"))) {
        return failure(requestId, 400, "INVALID_QUERY", "Unsupported query parameters.");
      }
      return await route.handle(requestId, request, db);
    } catch (error) {
      return errorResponse(requestId, error);
    }
  });
}

if (import.meta.main) Deno.serve(handleRequest);
