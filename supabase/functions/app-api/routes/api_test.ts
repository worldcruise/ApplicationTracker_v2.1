import { handleRequest } from "../index.ts";
import { profileInput } from "../modules/candidate-profile/validation.ts";
import { submission } from "../modules/application-workflow/validation.ts";
import { utc } from "../shared/validation.ts";
import { ApiError } from "../shared/errors.ts";
import type { CandidateProfile } from "../../../../shared/contracts/candidate-profile/index.ts";

const userId = "60000000-0000-4000-8000-000000000001";
const session = "70000000-0000-4000-8000-000000000001";
const token = "fixture." +
  btoa(JSON.stringify({ sub: userId, session_id: session, role: "authenticated", exp: 4102444800 })) +
  ".test";
const base = "https://mhmhxpjyyzydgcikvukz.supabase.co";
const extensionOrigin = "chrome-extension://iakjcdcjigijdnhbillboadndieaffje";
const data: CandidateProfile = {
  profileName: "Demo",
  nameData: { firstName: "A", lastName: "Demo", preferredName: false },
  addressData: { line1: "", city: "", state: "", postalCode: "", country: "" },
  contactData: { phoneDeviceType: "", phoneCountryCode: "", phoneNumber: "", email: "test@example.invalid" },
  jobData: [],
  educationData: [],
  skillsData: ["Analysis"],
  languageData: [{ language: "English", proficiency: "", fluent: true }],
  resumeData: { fileName: "Demo.pdf", fileSize: 123, dateUploaded: "", resumeBase64: "" },
  websiteData: { websites: [] },
  employmentData: { gender: "", ethnicity: "" },
};
const snapshot = {
  company: "Demo",
  role: "Engineer",
  salary: "",
  description: "Example job",
  sourceQueueId: "queue-a",
  sourceUrl: "https://source.example/a",
  applicationUrl: "https://employer.example/b",
  submissionConfirmation: { provider: "greenhouse", method: "success_message" },
};
const createdAt = "2026-01-01T00:00:00Z";
const profileRow = {
  user_id: userId,
  id: "abc",
  display_name: "omit",
  profile_data: data,
  revision: 1,
  created_at: createdAt,
  updated_at: createdAt,
};
const row = {
  user_id: userId,
  id: "app1",
  source_queue_id: "queue-a",
  company: "Demo",
  role: "Engineer",
  salary: "",
  description: "Example job",
  url: snapshot.sourceUrl,
  application_url: snapshot.applicationUrl,
  submission_confirmation: snapshot.submissionConfirmation,
  status: "applied",
  created_at: createdAt,
};
const account = { user_id: userId, role: "user", status: "approved" };

function check(ok: unknown, message = "Assertion failed"): asserts ok {
  if (!ok) throw new Error(message);
}
function invalid(fn: () => unknown, code: string) {
  try {
    fn();
  } catch (error) {
    check(error instanceof ApiError && error.status === 422 && error.code === code);
    return;
  }
  throw new Error("Invalid payload accepted");
}

type Step = Response | Error;
async function request(
  method: string,
  path: string,
  steps: Step[],
  body?: unknown,
  options: { auth?: Response; media?: string; anonymous?: boolean; noServiceKey?: boolean } = {},
) {
  const env = {
    SUPABASE_URL: base,
    SUPABASE_ANON_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "test-privileged",
  };
  const old = new Map<string, string | undefined>();
  const original = globalThis.fetch;
  const calls: Request[] = [];
  try {
    for (const [key, value] of Object.entries(env)) {
      old.set(key, Deno.env.get(key));
      Deno.env.set(key, value);
    }
    if (options.noServiceKey) Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
    globalThis.fetch = async (input, init) => {
      const call = new Request(input, init);
      calls.push(call);
      if (call.url === base + "/auth/v1/user") return options.auth ?? Response.json({ id: userId });
      const reply = steps.shift();
      if (!reply || reply instanceof Error) throw reply ?? new Error("Unexpected database call");
      return await Promise.resolve(reply);
    };
    const response = await handleRequest(
      new Request(base + "/app-api/v1/" + path, {
        method,
        headers: {
          Origin: extensionOrigin,
          "Content-Type": options.media ?? "application/json",
          ...(options.anonymous ? {} : { Authorization: "Bearer " + token }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    check(response.headers.get("Access-Control-Allow-Origin") === extensionOrigin);
    const payload = await response.json();
    check(typeof payload.requestId === "string" && response.headers.get("cache-control") === "no-store");
    check(
      payload.ok === response.ok &&
        (response.ok ? "data" in payload : typeof payload.error.retryable === "boolean"),
    );
    const serialized = JSON.stringify(payload);
    for (const marker of [token, "test-privileged", "test-anon", "private-detail", session]) {
      check(!serialized.includes(marker), "Internal value returned");
    }
    for (const call of calls) {
      check(new URL(call.url).origin === base && call.redirect === "error");
      const privileged = call.url === base + "/rest/v1/rpc/confirm_job_submission";
      check(call.headers.get("apikey") === (privileged ? "test-privileged" : "test-anon"));
      check(call.headers.get("Authorization") === "Bearer " + (privileged ? "test-privileged" : token));
    }
    check(!steps.length, "Expected upstream call missing");
    return { response, status: response.status, payload, calls };
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of old) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  }
}
const rows = (...values: unknown[]) => Response.json(values);
const problem = (code: string, message: string, status = 400) =>
  Response.json({ code, message, details: "private-detail" }, { status });

Deno.test("every protected route requires verification before data access", async () => {
  for (
    const [method, path] of [
      ["GET", "me"],
      ["GET", "profile"],
      ["POST", "profile"],
      ["PUT", "profile"],
      ["GET", "applications"],
      ["GET", "applications/abc"],
      ["POST", "applications/confirm"],
    ]
  ) {
    const anonymous = await request(method, path, [], undefined, { anonymous: true });
    check(anonymous.status === 401 && !anonymous.calls.length);
    const rejected = await request(method, path, [], undefined, {
      auth: new Response(null, { status: 401 }),
    });
    check(rejected.status === 401 && rejected.calls.length === 1);
  }
  const unknown = await request("GET", "admin", []);
  const denied = await request("DELETE", "profile", []);
  check(
    unknown.status === 404 && denied.status === 405 &&
      denied.response.headers.get("Allow") === "GET, POST, PUT",
  );
});

Deno.test("identity projects only verified ID and own status before a lease exists", async () => {
  for (const status of ["pending", "approved", "rejected", "suspended"]) {
    const result = await request("GET", "me", [rows({ ...account, status, reviewed_by: "private-detail" })]);
    check(result.status === 200 && result.calls.length === 2);
    check(JSON.stringify(result.payload.data) === JSON.stringify({ userId, accountStatus: status }));
    const url = new URL(result.calls[1].url);
    check(url.pathname === "/rest/v1/account_access" && url.searchParams.get("user_id") === "eq." + userId);
  }
  check((await request("GET", "me", [rows()])).status === 403);
  check((await request("GET", "me", [rows({ ...account, user_id: session })])).status === 503);
});

Deno.test("RLS-hidden results require proof of an active own lease before empty or 404", async () => {
  for (const path of ["profile", "applications", "applications/abc"]) {
    for (const change of [{ status: "pending" }, { status: "suspended" }, { role: "admin" }]) {
      const result = await request("GET", path, [rows({ ...account, ...change })]);
      check(result.status === 403 && result.calls.length === 2);
    }
    const empty = () =>
      path === "applications" ? Response.json([], { headers: { "content-range": "*/0" } }) : rows();
    const locked = await request("GET", path, [rows(account), empty(), rows()]);
    check(locked.status === 403 && new URL(locked.calls.at(-1)!.url).pathname === "/rest/v1/profiles");
    const active = await request("GET", path, [rows(account), empty(), rows({ id: userId })]);
    if (path === "applications") check(active.status === 200 && active.payload.data.length === 0);
    else {check(
        active.status === 404 &&
          active.payload.error.code === (path === "profile" ? "PROFILE_NOT_FOUND" : "NOT_FOUND"),
      );}
  }
});

Deno.test("profile accepts structured metadata only and enforces the exact write wrappers", async () => {
  for (
    const value of [
      {},
      { profile: data, userId },
      { profile: data, id: "forced" },
      { profile: data, expectedRevision: 1 },
      { profile: { ...data, jobData: [{ id: "only" }] } },
      { profile: { ...data, educationData: [{}] } },
      { profile: { ...data, skillsData: [42] } },
      { profile: { ...data, languageData: [false] } },
      { profile: { ...data, employmentData: { gender: "x", ethnicity: "" } } },
      { profile: { ...data, resumeData: { ...data.resumeData, resumeBase64: "file" } } },
      { profile: { ...data, resumeData: { ...data.resumeData, bytes: [1, 2] } } },
      { profile: { ...data, resumeData: { ...data.resumeData, fileSize: -1 } } },
      { profile: { ...data, skillsData: ["data:application/pdf;base64,JVBERi0="] } },
    ]
  ) {
    const result = await request("POST", "profile", [], value);
    check(
      result.status === 422 && result.payload.error.code === "INVALID_PROFILE" && result.calls.length === 1,
    );
  }
  for (const expectedRevision of [0, -1, 1.5, 2 ** 53, "1", undefined, null]) {
    invalid(() => profileInput({ profile: data, expectedRevision }, true), "INVALID_PROFILE");
  }
  const binary = await request("POST", "profile", [], data, { media: "application/pdf" });
  check(binary.status === 400 && binary.calls.length === 1);
});

Deno.test("profile reads, create and revision RPCs keep the FE-04 record and candidate token", async () => {
  for (const method of ["GET", "POST", "PUT"]) {
    const update = method === "PUT";
    const stored = { ...profileRow, revision: update ? 2 : 1 };
    const result = method === "GET"
      ? await request(method, "profile", [rows(account), rows(stored)])
      : await request(method, "profile", [update ? rows(stored) : Response.json(stored)], {
        profile: data,
        ...(update ? { expectedRevision: 1 } : {}),
      });
    check(result.status === (method === "POST" ? 201 : 200));
    const record = result.payload.data;
    check(Object.keys(record).sort().join() === "createdAt,id,profile,revision,studio,updatedAt");
    check(record.profile.resumeData.fileName === "Demo.pdf" && record.revision === stored.revision);
    if (method !== "GET") {
      const call = result.calls[1];
      check(call.url === base + "/rest/v1/rpc/" + (update ? "update" : "create") + "_candidate_profile");
      const input = await call.json();
      check(
        input.p_expected_revision === (update ? 1 : undefined) &&
          input.p_profile.resumeData.resumeBase64 === "",
      );
      check(Object.keys(input).length === (update ? 2 : 1));
    }
  }
  for (
    const [method, code, msg, status] of [
      ["POST", "23505", "PROFILE_ALREADY_EXISTS", 409],
      ["PUT", "PT409", "REVISION_CONFLICT", 409],
      ["PUT", "P0002", "PROFILE_NOT_FOUND", 404],
      ["PUT", "42501", "FORBIDDEN", 403],
    ] as const
  ) {
    const result = await request(method, "profile", [problem(code, msg, code === "P0002" ? 500 : 400)], {
      profile: data,
      ...(method === "PUT" ? { expectedRevision: 1 } : {}),
    });
    check(result.status === status && result.payload.error.code === msg);
  }
});

Deno.test("owned Application projections, status and internal range completion", async () => {
  const old = { ...row, id: "app2", source_queue_id: "queue-b", created_at: "2025-12-31T00:00:00Z" };
  const page = (value: unknown, range: string) =>
    Response.json([value], { status: 206, headers: { "Content-Range": range } });
  const result = await request("GET", "applications?status=applied", [
    rows(account),
    page(row, "0-0/2"),
    page(old, "1-1/2"),
  ]);
  check(result.status === 200 && result.payload.data.length === 2);
  const [first, second] = result.payload.data;
  check(
    first.id === row.id && second.id === old.id && first.sourceUrl === row.url &&
      first.applicationUrl === row.application_url,
  );
  check(first.description === row.description && first.salary === "" && !("user_id" in first));
  const query = new URL(result.calls[3].url).searchParams;
  check(
    query.get("offset") === "1" && query.get("user_id") === "eq." + userId &&
      query.get("status") === "eq.applied",
  );
  check(query.get("order") === "created_at.desc,id.asc" && query.get("deleted_at") === "is.null");
  const detail = await request("GET", "applications/app1", [
    rows(account),
    rows({ ...row, url: row.application_url }),
  ]);
  check(detail.status === 200 && detail.payload.data.sourceUrl === detail.payload.data.applicationUrl);
  check(new URL(detail.calls[2].url).searchParams.get("id") === "eq.app1");
  for (
    const path of ["applications?status=archived", "applications?status=offered", "applications?status="]
  ) {
    check((await request("GET", path, [])).status === 422);
  }
  for (
    const path of [
      "applications?limit=1",
      "applications?status=applied&status=applied",
      "profile?user_id=abc",
      "applications/abc?id=bad",
    ]
  ) {
    check((await request("GET", path, [])).status === 400);
  }
  check((await request("GET", "applications/a%2Fb", [])).status === 404);
});

Deno.test("unavailable, partial, stale-owner and malformed responses never become successful data", async () => {
  for (
    const [path, steps] of [
      ["applications", [rows(account), new Error("private-detail")]],
      ["applications", [rows(account), problem("42502", "private-detail", 503)]],
      ["applications", [rows(account), new Response("malformed")]],
      ["applications", [rows(account), Response.json({})]],
      ["applications", [rows(account), new Response("[]", { status: 206 })]],
      ["applications", [
        rows(account),
        Response.json([row], { headers: { "content-range": "0-0/2" } }),
        new Error("private-detail"),
      ]],
      ["applications/app1", [rows(account), rows({ ...row, user_id: session })]],
      ["applications/app1", [rows(account), rows({ ...row, id: "other" })]],
      ["applications/app1", [rows(account), rows({ ...row, url: "javascript:void(0)" })]],
      ["profile", [rows(account), rows({ ...profileRow, user_id: session })]],
      ["profile", [rows(account), rows({ ...profileRow, profile_data: {} })]],
    ] as [string, Step[]][]
  ) {
    const result = await request("GET", path, steps);
    check(result.status === 503 && result.payload.error.retryable && !("data" in result.payload));
  }
});

Deno.test("submission validation requires the eight-field snapshot and minimal positive evidence", () => {
  for (const method of ["success_message", "confirmation_page", "provider_confirmation"]) {
    submission({ ...snapshot, submissionConfirmation: { provider: "greenhouse", method } });
  }
  for (
    const change of [
      { company: " " },
      { role: "" },
      { description: "\t" },
      { salary: undefined },
      { sourceQueueId: "a b" },
      { candidateId: "injected" },
      { status: "applied" },
      { submissionConfirmation: null },
      { submissionConfirmation: { provider: " ", method: "success_message" } },
      { submissionConfirmation: { provider: "x".repeat(4096), method: "success_message" } },
      { submissionConfirmation: { ...snapshot.submissionConfirmation, method: "submit_click" } },
      { submissionConfirmation: { ...snapshot.submissionConfirmation, email: "not permitted" } },
    ]
  ) invalid(() => submission({ ...snapshot, ...change }), "INVALID_SUBMISSION");
  invalid(() => submission({ ...snapshot, applicationUrl: "https://a:b@employer.example" }), "INVALID_URL");
});

Deno.test("a malformed or unrelated service receipt cannot acknowledge a submission", async () => {
  for (
    const change of [{ id: "" }, { sourceQueueId: "other" }, { role: "different" }, { status: "pending" }, {
      user_id: session,
    }, { submissionConfirmation: { method: "confirmation_page", provider: "greenhouse" } }]
  ) {
    const receipt = {
      replayed: true,
      application: { ...snapshot, id: "app", status: "applied", createdAt, ...change },
    };
    const result = await request("POST", "applications/confirm", [Response.json(receipt)], snapshot);
    check(result.status === 503 && result.payload.error.retryable);
  }
});

Deno.test("confirmation and table times agree across offsets without losing microseconds", () => {
  check(utc("2026-12-21T20:30:17.441427-05:00") === "2026-12-22T01:30:17.441427Z");
  check(utc("2026-12-22T01:30:17.441427+00:00") === "2026-12-22T01:30:17.441427Z");
});

Deno.test("candidate operations do not require a service key and confirmation cannot fall back", async () => {
  const options = { noServiceKey: true };
  check((await request("GET", "me", [rows(account)], undefined, options)).status === 200);
  check(
    (await request("POST", "profile", [Response.json(profileRow)], { profile: data }, options)).status ===
      201,
  );
  check(
    (await request("GET", "applications/app1", [rows(account), rows(row)], undefined, options)).status ===
      200,
  );
  const result = await request("POST", "applications/confirm", [], snapshot, options);
  check(result.status === 503 && result.calls.length === 1 && result.payload.error.retryable);
});

Deno.test("only a verified replay may acknowledge a historical lifecycle status", async () => {
  const application = { ...snapshot, id: "archived-id", status: "archived", createdAt };
  for (const replayed of [false, true]) {
    const result = await request(
      "POST",
      "applications/confirm",
      [Response.json({ replayed, application })],
      snapshot,
    );
    if (!replayed) check(result.status === 503);
    else {
      check(result.status === 200 && result.payload.data.status === "applied");
      check(result.payload.data.id === application.id && result.payload.data.createdAt === createdAt);
    }
  }
});
