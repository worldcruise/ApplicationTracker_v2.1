import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
const bundle = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
export * from "./extension/src/core/api-client/applications";
export {MockApiAdapter} from "./extension/src/core/api-client/mock";
`,
  },
  bundle: true,
  format: "esm",
  write: false,
});
const { ApplicationClient, SupabaseApiAdapter, MockApiAdapter, historyRows } =
  await import(
    "data:text/javascript;base64," +
      Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  );
const job = {
  id: "app-a",
  sourceQueueId: "queue-a",
  company: "Test Engineering",
  role: "Architect",
  salary: "",
  sourceUrl: "https://source.test/posting/3",
  applicationUrl: "https://employer.test/jobs/937",
  description: "Test description",
  status: "applied",
  createdAt: "2026-10-01T18:05:00Z",
  submissionConfirmation: { provider: "greenhouse", method: "success_message" },
};
const other = {
  ...job,
  id: "app-b",
  company: "Copper",
  sourceQueueId: "queue-b",
  createdAt: "2026-10-02T05:00:00+04:00",
};
test("newest first, collapse only identical replays and retain both URLs", () => {
  assert.deepEqual(historyRows([job, other, { ...job }]), [other, job]);
  assert.throws(() => historyRows([job, { ...job, company: "Other" }]), {
    code: "BAD_HISTORY",
  });
  assert.throws(() => historyRows([job, { ...job, id: "new" }]), {
    code: "BAD_HISTORY",
  });
});
test("reject incomplete records, unsafe links, unapproved statuses and invalid evidence", () => {
  for (const patch of [
    { id: "" },
    { status: "Pending" },
    { status: "interview" },
    { company: " " },
    { createdAt: "bad" },
    { salary: null },
    { applicationUrl: "javascript:void(0)" },
    { sourceUrl: "https://user:pass@source.test" },
    { submissionConfirmation: { provider: "x", method: "click" } },
  ]) {
    assert.throws(() => historyRows([{ ...job, ...patch }]), {
      code: "BAD_HISTORY",
    });
  }
  assert.throws(() => historyRows(null), { code: "BAD_HISTORY" });
  assert.equal(
    historyRows([{ ...job, applicationUrl: job.sourceUrl }])[0].applicationUrl,
    job.sourceUrl,
  );
});
const root = "https://fixture.test/functions/v1/app-api";
const api = () => new SupabaseApiAdapter(root, async () => "fixture");
test("authenticated GET list and detail use the approved app-api routes and candidate token", async (t) => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push(url);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Authorization, "Bearer fixture");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(init.body, undefined);
    return Response.json({
      ok: true,
      requestId: "req",
      data: requests.length === 1 ? [job, other, job] : job,
    });
  });
  assert.deepEqual(await api().applications(), [other, job]);
  assert.deepEqual(await api().application(job.id), job);
  assert.deepEqual(requests, [
    root + "/v1/applications",
    root + "/v1/applications/app-a",
  ]);
  await assert.rejects(api().application("../confirm"), { code: "NOT_FOUND" });
  assert.equal(requests.length, 2);
});
test("HTTP status, inaccessible detail and network failures never become empty history", async (t) => {
  let reply;
  t.mock.method(globalThis, "fetch", async () => {
    if (!reply) throw TypeError("offline");
    return reply;
  });
  await assert.rejects(api().applications(), { code: "OFFLINE" });
  for (const [status, code] of [
    [501, "NOT_IMPLEMENTED"],
    [401, "UNAUTHORIZED"],
    [403, "FORBIDDEN"],
    [404, "HISTORY_FAILED"],
    [503, "HISTORY_FAILED"],
  ]) {
    reply = new Response("", { status });
    await assert.rejects(api().applications(), { code });
  }
  reply = Response.json({ ok: true, requestId: "x", data: {} });
  await assert.rejects(api().applications(), { code: "BAD_HISTORY" });
  for (const [status, code] of [
    [401, "UNAUTHORIZED"],
    [403, "FORBIDDEN"],
    [404, "NOT_FOUND"],
    [501, "NOT_IMPLEMENTED"],
  ]) {
    reply = new Response("", { status });
    await assert.rejects(api().application(job.id), {
      code,
    });
  }
  reply = Response.json({ ok: true, requestId: "req", data: other });
  await assert.rejects(api().application(job.id), { code: "NOT_FOUND" });
});
test("read results are scoped to the authenticated candidate and fenced across lease replacement", async () => {
  const fixtures = {
    get: async (k) => ({
      [k]: { mockApplications: [job], "mockApplications.mock:second": [other] }[
        k
      ],
    }),
  };
  let scope = {};
  const first = new ApplicationClient(
    new MockApiAdapter({}, fixtures),
    () => scope,
  );
  const second = new ApplicationClient(
    new MockApiAdapter({}, fixtures, "mock:second"),
    () => scope,
  );
  assert.deepEqual(await first.list(), [job]);
  assert.deepEqual(await second.list(), [other]);
  await assert.rejects(second.get(job.id), { code: "NOT_FOUND" });
  const list = first.list(),
    detail = first.get(job.id);
  scope = {};
  await Promise.all([
    assert.rejects(list, { code: "ACCESS_DENIED" }),
    assert.rejects(detail, { code: "ACCESS_DENIED" }),
  ]);
});
