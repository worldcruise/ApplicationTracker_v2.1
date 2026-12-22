import { failure } from "./errors.ts";

const developmentProject = "https://mhmhxpjyyzydgcikvukz.supabase.co";
const developmentOrigin = "chrome-extension://iakjcdcjigijdnhbillboadndieaffje";
const allowedHeaders = ["authorization", "content-type"];

// No production extension ID has been approved. Never infer trust from
// the incoming Host, Origin, or a caller-supplied project reference.
export async function withCors(
  request: Request,
  requestId: string,
  methods: string[],
  dispatch: () => Promise<Response>,
): Promise<Response> {
  const origin = request.headers.get("origin");
  const preflight = request.method === "OPTIONS";
  const allowed = origin === developmentOrigin &&
    Deno.env.get("SUPABASE_URL")?.replace(/\/$/, "") === developmentProject;
  const denied = () => failure(requestId, 403, "FORBIDDEN", "Cross-origin request denied.");
  let response: Response;
  if ((origin !== null || preflight) && !allowed) {
    response = denied();
  } else if (preflight) {
    const method = request.headers.get("access-control-request-method");
    const headers = request.headers.get("access-control-request-headers");
    if (
      !method || !methods.includes(method) ||
      (headers !== null &&
        headers.split(",").some((key) => !allowedHeaders.includes(key.trim().toLowerCase())))
    ) {
      response = denied();
    } else {
      response = new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Methods": methods.join(", "),
          "Access-Control-Allow-Headers": allowedHeaders.join(", "),
        },
      });
    }
  } else {
    // Non-browser callers and same-origin requests still require a verified JWT.
    response = await dispatch();
  }
  response.headers.set(
    "Vary",
    preflight ? "Origin, Access-Control-Request-Method, Access-Control-Request-Headers" : "Origin",
  );
  if (allowed) response.headers.set("Access-Control-Allow-Origin", developmentOrigin);
  return response;
}
