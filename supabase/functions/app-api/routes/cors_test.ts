import { handleRequest } from "../index.ts";

const origin = "chrome-extension://iakjcdcjigijdnhbillboadndieaffje";
const project = "https://mhmhxpjyyzydgcikvukz.supabase.co";
const methods = [
  ["me", "GET"],
  ["profile", "GET"],
  ["profile", "POST"],
  ["profile", "PUT"],
  ["applications", "GET"],
  ["applications/abc", "GET"],
  ["applications/confirm", "POST"],
];

function check(condition: boolean) {
  if (!condition) throw new Error("Unexpected CORS response");
}

function send(
  from: string | null,
  path = "profile",
  method = "OPTIONS",
  requested = "POST",
  headers = "Authorization, Content-Type",
) {
  return handleRequest(
    new Request(project + "/functions/v1/app-api/v1/" + path, {
      method,
      headers: {
        ...(from === null ? {} : { Origin: from }),
        ...(method === "OPTIONS"
          ? {
            "Access-Control-Request-Method": requested,
            "Access-Control-Request-Headers": headers,
          }
          : {}),
      },
    }),
  );
}

Deno.test("exact development origin, route-specific preflights and JWT enforcement on all seven operations", async () => {
  const previous = Deno.env.get("SUPABASE_URL");
  const restore = () =>
    previous === undefined ? Deno.env.delete("SUPABASE_URL") : Deno.env.set("SUPABASE_URL", previous);
  try {
    Deno.env.set("SUPABASE_URL", project);
    for (const [path, method] of methods) {
      const preflight = await send(origin, path, "OPTIONS", method);
      check(preflight.status === 204 && preflight.body === null);
      const headers = preflight.headers;
      check(headers.get("access-control-allow-origin") === origin);
      check(headers.get("access-control-allow-methods")!.split(", ").includes(method));
      check(headers.get("access-control-allow-headers") === "authorization, content-type");
      check(!headers.has("access-control-allow-credentials"));
      check(headers.get("vary")!.includes("Access-Control-Request-Headers"));
      const response = await send(origin, path, method);
      check(response.status === 401 && (await response.json()).error.code === "UNAUTHORIZED");
      check(response.headers.get("access-control-allow-origin") === origin);
      check(response.headers.get("vary") === "Origin");
    }
    for (
      const from of [
        "null",
        "",
        origin + "/",
        origin + ".invalid",
        origin + ", https://evil.invalid",
        "https://iakjcdcjigijdnhbillboadndieaffje",
        "chrome-extension://" + "a".repeat(32),
      ]
    ) {
      for (const method of ["OPTIONS", "POST"]) {
        const response = await send(from, "profile", method);
        check(response.status === 403 && !response.headers.has("access-control-allow-origin"));
      }
    }
    for (
      const response of [
        await send(null),
        await send(origin, "unknown"),
        await send(origin, "applications/confirm", "OPTIONS", "GET"),
        await send(origin, "me", "OPTIONS", "DELETE"),
        await send(origin, "profile", "OPTIONS", "PUT", "Authorization, X-Other"),
      ]
    ) check(response.status === 403 && !response.headers.has("access-control-allow-methods"));
    const direct = await send(null, "profile", "GET");
    check(direct.status === 401 && !direct.headers.has("access-control-allow-origin"));
    Deno.env.set("SUPABASE_URL", "https://other-project.invalid");
    check((await send(origin)).status === 403);
    Deno.env.delete("SUPABASE_URL");
    check((await send(origin)).status === 403);
  } finally {
    restore();
  }
});
