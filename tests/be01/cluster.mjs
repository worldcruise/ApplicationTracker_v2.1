// Offline BE-01 database harness. Only a newly initialized, password-protected
// loopback cluster is accepted. No linked project or database URL is read.
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { join, resolve, dirname, basename } from "node:path";
import {
  readFileSync,
  readdirSync,
  realpathSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import assert from "node:assert/strict";

const root = realpathSync(".tmp/be01");
const tools = createRequire(join(root, "tools.cjs"));
const { Pool } = tools("pg");
const binaries = join(root, "node_modules", "@embedded-postgres", "windows-x64", "native", "bin");
const host = "127.0.0.1";

async function unusedPort() {
  const server = createServer();
  server.listen(0, host);
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

function run(binary, args) {
  const child = spawnSync(join(binaries, binary + ".exe"), args, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 60000,
    stdio: binary === "pg_ctl" ? "ignore" : "pipe",
  });
  if (child.status !== 0) throw new Error(child.error?.message || child.stderr || binary + " failed");
}

async function initialize(pool) {
  await pool.query(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb);
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims',true),'')::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select (auth.jwt()->>'sub')::uuid
    $$;
    grant usage on schema auth to authenticated, service_role, anon;
  `);
  const sql = (folder) =>
    readdirSync(folder)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => readFileSync(join(folder, f), "utf8"));
  const migrations = sql("supabase/migrations");
  assert.equal(migrations.length, 8);
  for (const statement of migrations) await pool.query(statement);
  const tests = sql("supabase/tests");
  assert.equal(tests.length, 4);
  for (const test of tests) {
    const result = await pool.query(test);
    assert.equal(result.at(-1).command, "ROLLBACK");
  }
  console.log("PASS seven original migrations, BE-01B profile validation and four SQL verification scripts");
}

export async function withDatabase(test) {
  const port = await unusedPort();
  const password = randomUUID();
  const dir = mkdtempSync(join(root, "cluster-"));
  const data = join(dir, "data");
  const pwd = join(dir, "bootstrap");
  let started = false;
  const pool = new Pool({
    host,
    port,
    user: "postgres",
    password,
    database: "postgres",
    ssl: false,
    max: 12,
    connectionTimeoutMillis: 5000,
  });
  try {
    writeFileSync(pwd, password + "\n", { flag: "wx", mode: 0o600 });
    run("initdb", [
      "-D",
      data,
      "-U",
      "postgres",
      "--pwfile=" + pwd,
      "-A",
      "scram-sha-256",
      "--no-sync",
      "--locale=C",
      "--encoding=UTF8",
    ]);
    unlinkSync(pwd);
    run("pg_ctl", [
      "-D",
      data,
      "-l",
      join(dir, "server.log"),
      "-o",
      "-h " + host + " -p " + port + " -F",
      "-w",
      "start",
    ]);
    started = true;
    const result = await pool.query("show data_directory");
    assert.equal(realpathSync(result.rows[0].data_directory), realpathSync(data));
    await initialize(pool);
    await test(pool);
  } finally {
    await pool.end();
    if (started) run("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
    const target = realpathSync(dir);
    assert.equal(dirname(target), root);
    assert.ok(basename(target).startsWith("cluster-") && target === resolve(dir));
    rmSync(target, { recursive: true, force: true, maxRetries: 5 });
  }
}
