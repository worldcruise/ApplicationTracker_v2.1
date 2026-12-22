import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSync } from "esbuild";

test("the extension grants the exact development project without a broad or optional host", () => {
  const manifest = JSON.parse(readFileSync("extension/manifest.json", "utf8"));
  assert.deepEqual(manifest.host_permissions, [
    "https://mhmhxpjyyzydgcikvukz.supabase.co/*",
  ]);
  assert.deepEqual(manifest.optional_host_permissions ?? [], []);
});

const bundle = buildSync({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      export { SessionManager } from "./extension/src/background/session-manager";
      export { ApplicationClient, SupabaseApiAdapter } from "./extension/src/core/api-client/applications";
    `,
  },
  bundle: true,
  format: "esm",
  write: false,
});
const { ApplicationClient, SupabaseApiAdapter, SessionManager } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);

function worker() {
  const memory = { untouchedDraft: "local" };
  const notifications = [];
  const lease = {
    candidateId: "test",
    account: async () => "approved",
    acquire: async () => ({
      acquired: true,
      expires_at: new Date(Date.now() + 600000).toISOString(),
    }),
    signIn: async () => {},
    heartbeat: async () => true,
    signOut: async () => {},
    release: async () => true,
  };
  const storage = {
    get: async () => memory,
    set: async (patch) => Object.assign(memory, patch),
    remove: async (key) => delete memory[key],
  };
  const scope = {
    current: undefined,
    activate: async () => {
      scope.current ??= {};
    },
    lock: () => {
      scope.current = undefined;
    },
  };
  let alarm;
  const alarms = {
    get: async () => alarm,
    create: async (_, value) => {
      alarm = value;
    },
    clear: async () => {
      alarm = undefined;
    },
  };
  const start = () =>
    new SessionManager(
      lease,
      alarms,
      storage,
      (lost) => notifications.push(lost),
      scope,
    );
  const adapter = new SupabaseApiAdapter(
    "https://fixture.invalid/functions/v1/app-api",
    async () => "fixture",
  );
  const client = new ApplicationClient(adapter, () => scope.current);
  return { start, scope, client, memory, notifications, alarms };
}

for (const [status, code, state, retry] of [
  [401, "UNAUTHORIZED", "signed-out", "account.signIn"],
  [403, "FORBIDDEN", "expired", "lease.acquire"],
]) {
  test(
    "Tracker " +
      status +
      " locks the worker, survives restart and allows explicit recovery",
    async (t) => {
      const { start, scope, client, memory, notifications, alarms } = worker();
      const first = start();
      assert.equal(await first.run("startup"), "active");
      const previous = scope.current;
      let result = status;
      t.mock.method(globalThis, "fetch", async () =>
        result === 200
          ? Response.json({ ok: true, requestId: "fixture", data: [] })
          : new Response(null, { status: result }),
      );
      await assert.rejects(client.get("known"), { code });
      assert.equal(scope.current, undefined);
      assert.equal(memory.leaseUntil, undefined);
      assert.equal(memory.untouchedDraft, "local");
      assert.equal(await alarms.get(), undefined);
      assert.deepEqual(notifications, [false, true]);
      const restarted = start();
      assert.equal(await restarted.run("recover"), state);
      if (status === 401)
        assert.equal(await restarted.run("lease.acquire"), "signed-out");
      assert.equal(await restarted.run(retry), "active");
      assert.notEqual(scope.current, previous);
      result = 404;
      await assert.rejects(client.get("missing"), { code: "NOT_FOUND" });
      assert.equal(await restarted.run("account.get"), "active");
      result = 200;
      assert.deepEqual(await client.list(), []);
      result = status;
      await assert.rejects(client.list(), { code });
      assert.equal(await restarted.run("account.get"), state);
    },
  );
}

test("a late denial cannot lock a replacement lease", async (t) => {
  const { start, scope, client } = worker();
  const manager = start();
  await manager.run("startup");
  const waiting = Promise.withResolvers();
  const sent = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", () => {
    sent.resolve();
    return waiting.promise;
  });
  const pending = client.get("prior");
  await sent.promise;
  await manager.run("account.signIn");
  const replacement = scope.current;
  waiting.resolve(new Response(null, { status: 401 }));
  await assert.rejects(pending, { code: "ACCESS_DENIED" });
  assert.equal(await manager.run("account.get"), "active");
  assert.equal(scope.current, replacement);
});
