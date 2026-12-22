// Translate the handler's narrow Supabase HTTP surface into parameterized
// queries on a disposable cluster. Both JWT verification and PostgREST are
// simulated. Roles, RLS, leases, locks, triggers and RPCs run in PostgreSQL.
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { handleRequest } from "../../supabase/functions/app-api/index.ts";

export const origin = "https://local-test.invalid";
export const root = origin + "/functions/v1/app-api";

export async function transaction(pool, role, claims, work) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    if (role === "authenticated") {
      await client.query("set local role authenticated");
      await client.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)]);
    } else if (role === "service_role") {
      await client.query("set local role service_role");
    } else assert.equal(role, "owner");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function localApi(pool, test) {
  const fixtures = new Map();
  function identity(id = randomUUID()) {
    const claims = { sub: id, session_id: randomUUID(), role: "authenticated", exp: 4102444800 };
    const token = "test." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".fixture";
    fixtures.set(token, claims);
    return { id, token, claims };
  }
  const config = {
    SUPABASE_URL: origin,
    SUPABASE_ANON_KEY: "anon-fixture",
    SUPABASE_SERVICE_ROLE_KEY: "restricted-fixture",
  };
  const prior = globalThis.fetch;
  const deno = globalThis.Deno;
  const faults = [];
  // Deno owns a read-only global. Stub only its environment reader there.
  // Node needs the minimal Deno shim used by the Edge Function.
  const originalGet = deno?.env.get;
  const fixtureGet = (key) => config[key];
  if (deno) deno.env.get = fixtureGet;
  else globalThis.Deno = { env: { get: fixtureGet } };
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const path = url.pathname;
    const bearer = request.headers.get("authorization")?.slice(7);
    const claims = fixtures.get(bearer);
    try {
      assert.equal(url.origin, origin);
      if (path.startsWith("/functions/v1/app-api/v1/")) return await handleRequest(request);
      const privileged = path === "/rest/v1/rpc/confirm_job_submission";
      assert.equal(
        request.headers.get("apikey"),
        privileged ? config.SUPABASE_SERVICE_ROLE_KEY : config.SUPABASE_ANON_KEY,
      );
      if (privileged) assert.equal(bearer, config.SUPABASE_SERVICE_ROLE_KEY);
      else assert.ok(claims);
      if (path === "/auth/v1/user") return Response.json({ id: claims.sub });
      return await transaction(
        pool,
        privileged ? "service_role" : "authenticated",
        claims,
        async (client) => {
          if (request.method === "GET") return await select(client, url, claims.sub, request.headers);
          assert.equal(request.method, "POST");
          const args = await request.json();
          if (privileged) {
            const {
              rows: [row],
            } = await client.query("select public.confirm_job_submission($1,$2,$3) as result", [
              args.p_user_id,
              args.p_session_id,
              args.p_submission,
            ]);
            return Response.json(row.result);
          }
          if (path === "/rest/v1/rpc/create_candidate_profile") {
            const { rows } = await client.query(
              "select to_jsonb(saved) as result from public.create_candidate_profile($1) saved",
              [args.p_profile],
            );
            return Response.json(rows[0].result);
          }
          assert.equal(path, "/rest/v1/rpc/update_candidate_profile");
          const { rows } = await client.query(
            "select to_jsonb(saved) as result from public.update_candidate_profile($1,$2) saved",
            [args.p_expected_revision, args.p_profile],
          );
          return Response.json(rows[0].result);
        },
      );
    } catch (error) {
      if (!["PT409", "P0002", "42501", "23505", "23514", "22023"].includes(error.code)) {
        faults.push(error);
        throw error;
      }
      return Response.json(
        { code: error.code, message: error.message },
        { status: error.code === "P0002" ? 500 : 400 },
      );
    }
  };
  try {
    await test({ identity });
  } finally {
    globalThis.fetch = prior;
    if (deno === undefined) delete globalThis.Deno;
    else deno.env.get = originalGet;
    if (faults.length) throw faults[0];
  }
}

async function select(client, url, owner, headers) {
  const q = url.searchParams;
  const table = url.pathname.slice("/rest/v1/".length);
  assert.ok(["account_access", "profiles", "candidate_profiles", "application_records"].includes(table));
  assert.equal(q.get(table === "profiles" ? "id" : "user_id"), "eq." + owner);
  const cols = q.get("select");
  assert.match(cols, /^[a-z_]+(,[a-z_]+)*$/);
  if (table !== "application_records") {
    const key = table === "profiles" ? "id" : "user_id";
    // Keep bigint revisions as JSON numbers. The Node driver returns raw int8 columns as strings.
    const { rows } = await client.query(
      `select to_jsonb(saved) as result from (select ${cols} from public.${table} where ${key}=$1) saved`,
      [owner],
    );
    return Response.json(rows.map((r) => r.result));
  }
  assert.equal(q.get("status"), "eq.applied");
  assert.equal(q.get("deleted_at"), "is.null");
  assert.equal(q.get("order"), "created_at.desc,id.asc");
  const detail = q.get("id");
  if (detail) assert.match(detail, /^eq\.[a-zA-Z0-9_-]+$/);
  const result = await client.query(
    `select to_jsonb(saved) as value from (select ${cols} from public.application_records
    where user_id=$1 and status=$2 and deleted_at is null and ($3::text is null or id=$3)
    order by created_at desc, id asc) saved`,
    [owner, "applied", detail?.slice(3) ?? null],
  );
  const rows = result.rows.map((r) => r.value);
  if (detail) return Response.json(rows);
  assert.equal(headers.get("Prefer"), "count=exact");
  // Simulate a deliberately low response cap to force more than one Data API call.
  const offset = Number(q.get("offset") || 0);
  const page = rows.slice(offset, offset + 2);
  const range = page.length ? `${offset}-${offset + page.length - 1}/${rows.length}` : "*/0";
  return Response.json(page, {
    headers: { "content-range": range },
    status: page.length < rows.length ? 206 : 200,
  });
}
