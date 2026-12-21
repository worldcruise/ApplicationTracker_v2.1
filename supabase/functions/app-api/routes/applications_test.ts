import { handleRequest } from "../index.ts";
import { validJobUrl } from "../shared/validation.ts";

const userId = "30000000-0000-4000-8000-000000000001";
const sessionId = "50000000-0000-4000-8000-000000000001";
const baseUrl = "https://fixture.invalid";
const job = {
  sourceQueueId: "40000000-0000-4000-8000-000000000001",
  company: "Example LLC",
  role: "Engineer",
  salary: "",
  description: "Job description",
  sourceUrl: "https://jobs.example.org/123",
  applicationUrl: "http://apply.example.org/123?ref=jobs",
  submissionConfirmation: { method: "success_message", provider: "greenhouse" },
};

function check(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

// A synthetic token alone must never authorize a call. The Auth response
// is mocked separately and tests run without network permissions.
function token(overrides: Record<string, unknown> = {}) {
  const claims = { sub: userId, session_id: sessionId, exp: 4102444800, role: "authenticated", ...overrides };
  return "header." + btoa(JSON.stringify(claims)).replace(/=+$/, "") + ".signature";
}

async function confirm(options: {
  bearer?: string;
  body?: unknown;
  auth?: Response;
  rpc?: Response;
} = {}) {
  const calls: Request[] = [];
  const originalFetch = globalThis.fetch;
  const settings = {
    SUPABASE_URL: baseUrl,
    SUPABASE_ANON_KEY: "fixture-anon",
    SUPABASE_SERVICE_ROLE_KEY: "fixture-privileged",
  };
  const previous = new Map<string, string | undefined>();
  try {
    for (const [name, value] of Object.entries(settings)) {
      previous.set(name, Deno.env.get(name));
      Deno.env.set(name, value);
    }
    globalThis.fetch = (input, init) => {
      const call = new Request(input, init);
      calls.push(call);
      if (call.url === baseUrl + "/auth/v1/user") {
        return Promise.resolve(options.auth ?? Response.json({ id: userId }));
      }
      if (call.url === baseUrl + "/rest/v1/rpc/confirm_job_submission" && options.rpc) {
        return Promise.resolve(options.rpc);
      }
      return Promise.reject(new Error("Unexpected outbound request"));
    };

    const response = await handleRequest(
      new Request(baseUrl + "/functions/v1/app-api/v1/applications/confirm", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + (options.bearer ?? token()),
          "Content-Type": "application/json",
        },
        body: typeof options.body === "string" ? options.body : JSON.stringify(options.body ?? job),
      }),
    );
    const body = await response.json();
    check(!JSON.stringify(body).includes("fixture-privileged"), "Privileged credential exposed");
    check(typeof body.requestId === "string", "Missing request ID");
    return { calls, status: response.status, body };
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of previous) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
}

Deno.test("confirmation uses separate verified context and server credentials for create and replay", async () => {
  const application = { ...job, id: "stored", status: "applied", createdAt: "2026-12-21T12:00:00Z" };
  for (const replayed of [false, true]) {
    const bearer = token();
    const result = await confirm({ bearer, rpc: Response.json({ replayed, application }) });
    check(result.status === (replayed ? 200 : 201) && result.body.ok, "Unexpected status");
    check(JSON.stringify(result.body.data) === JSON.stringify(application), "Changed application contract");
    check(result.calls.length === 2, "Expected Auth verification followed by one RPC");
    const [auth, rpc] = result.calls;
    check(auth.url === baseUrl + "/auth/v1/user" && auth.method === "GET", "Missing verification");
    check(auth.headers.get("Authorization") === "Bearer " + bearer, "Auth verified a different token");
    check(auth.headers.get("apikey") === "fixture-anon", "Auth received a privileged key");
    check(
      rpc.method === "POST" && rpc.headers.get("Authorization") === "Bearer fixture-privileged",
      "Missing service authorization",
    );
    check(rpc.headers.get("apikey") === "fixture-privileged", "Missing service API key");
    const args = await rpc.json();
    check(args.p_user_id === userId && args.p_session_id === sessionId, "Incorrect actor or session");
    check(JSON.stringify(args.p_submission) === JSON.stringify(job), "Changed submission payload");
  }
});

Deno.test("unverified, expired, mismatched and incomplete identities cannot reach confirmation", async () => {
  const rejected = await confirm({ auth: new Response(null, { status: 401 }) });
  check(rejected.status === 401 && rejected.calls.length === 1, "Auth rejection ignored");
  for (
    const bearer of [
      "bad",
      token({ exp: 0 }),
      token({ sub: sessionId }),
      token({ session_id: null }),
      token({ session_id: "invalid" }),
      token({ role: "service_role" }),
    ]
  ) {
    const result = await confirm({ bearer });
    check(result.status === 401 && result.calls.length <= 1, "Invalid identity reached RPC");
  }
  const unavailable = await confirm({ auth: new Response(null, { status: 503 }) });
  check(unavailable.status === 503 && unavailable.calls.length === 1, "Auth failure did not fail closed");
});

Deno.test("the body cannot choose the candidate, session or company key", async () => {
  for (const field of ["userId", "p_user_id", "sessionId", "p_session_id", "company_key", "companyKey"]) {
    const result = await confirm({ body: { ...job, [field]: "forged" } });
    check(result.status === 422 && result.calls.length === 1, "Unexpected field accepted: " + field);
  }
  const invalid = await confirm({ body: "{" });
  check(invalid.status === 400 && invalid.calls.length === 1, "Malformed JSON accepted");
});

Deno.test("both job URLs require parseable HTTP(S) URLs with valid hosts", async () => {
  for (const url of ["HTTP://example.com", "https://münchen.example/jobs", "https://[::1]:8080/a"]) {
    check(validJobUrl(url), "Valid URL rejected: " + url);
  }
  for (
    const value of [
      null,
      123,
      "/relative",
      "file:///tmp",
      "ftp://example.org",
      "javascript:alert(1)",
      "https:",
      "https:///path",
      "https://:443",
      "https://bad host",
      "https://a..b",
      "https://-a.example",
      "https://[invalid]",
      "https://host:99999",
      "https://example.org/%zz",
      "http://foo\\bar",
    ]
  ) {
    for (const field of ["sourceUrl", "applicationUrl"]) {
      const result = await confirm({ body: { ...job, [field]: value } });
      check(
        result.status === 422 && result.body.error.code === "INVALID_URL" && result.calls.length === 1,
        "Invalid " + field + " reached confirmation",
      );
    }
  }
});

Deno.test("confirmation maps domain conflicts and conceals upstream error details", async () => {
  for (
    const [code, message, status] of [
      ["23505", "DUPLICATE_COMPANY", 409],
      ["PT409", "IDEMPOTENCY_CONFLICT", 409],
      ["42501", "FORBIDDEN", 403],
      ["P0002", "PROFILE_NOT_FOUND", 404],
      ["23514", "INVALID_SUBMISSION", 422],
      ["40001", "SERVICE_UNAVAILABLE", 503],
    ] as const
  ) {
    const rpc = Response.json({ code, message, details: "fixture-privileged" }, { status: 400 });
    const result = await confirm({ rpc });
    check(result.status === status && result.body.error.code === message, "Wrong mapping for " + code);
  }
});
