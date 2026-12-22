import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { profileInput } from "../../supabase/functions/app-api/modules/candidate-profile/validation.ts";
import { withDatabase } from "./cluster.mjs";
import { localApi, root, transaction } from "./transport.mjs";

// Run the actual FE-04 validators and FE-08/09 transports against app-api.
const backendOnly = process.argv.includes("--backend-only");
if (backendOnly)
  console.log("Backend-only run. Extension adapter assertions disabled.");
const bundle =
  !backendOnly &&
  buildSync({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
export { ProfileClient } from "./extension/src/modules/candidate-profile/profile-client";
export { LocalError } from "./extension/src/core/storage/database";
export { checkProfile, profileForStorage } from "./extension/src/modules/candidate-profile/model";
export { validate } from "./extension/src/modules/candidate-profile/profile-repository";
export { AppApiConfirmation, confirmApplication } from "./extension/src/core/api-client/confirmation";
export { SupabaseApiAdapter } from "./extension/src/core/api-client/applications";
`,
    },
    bundle: true,
    write: false,
    format: "esm",
  });
const frontend =
  !backendOnly &&
  (await import(
    "data:text/javascript;base64," +
      Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  ));

function profile(name) {
  const p = {
    profileName: name,
    nameData: { firstName: name, lastName: "Fixture", preferredName: false },
    addressData: {
      line1: "",
      city: "",
      state: "",
      postalCode: "",
      country: "",
    },
    contactData: {
      phoneDeviceType: "",
      phoneCountryCode: "",
      phoneNumber: "",
      email: name.toLowerCase() + "@example.invalid",
    },
    jobData: [],
    educationData: [],
    languageData: [{ language: "English", proficiency: "", fluent: true }],
    skillsData: ["Design", "Development"],
    resumeData: {
      fileName: name + ".docx",
      fileSize: 1234,
      dateUploaded: "2026-01-01",
      resumeBase64: "",
    },
    websiteData: { websites: ["https://example.invalid"] },
    employmentData: { gender: "", ethnicity: "" },
  };
  p.jobData = ["One", "Two"].map((id) => ({
    id,
    jobTitle: "Developer",
    company: "Example " + id,
    location: "",
    startDate: "2021-03",
    endDate: "",
    currentlyWorkHere: false,
    description: "",
  }));
  p.educationData = [
    {
      id: "college",
      degreeName: "",
      school: "Test School",
      degree: "",
      fieldOfStudy: "",
      currentlyAttending: false,
      startDate: "",
      endDate: "",
      gpa: "",
    },
  ];
  return frontend ? frontend.profileForStorage(p) : p;
}

function submission(company, sourceQueueId) {
  return {
    sourceQueueId,
    company,
    role: "Designer",
    salary: "",
    description: "First line\nSecond line",
    sourceUrl: "https://source.example/item",
    applicationUrl: "https://job-boards.greenhouse.io/fixture/jobs/123",
    submissionConfirmation: {
      provider: "greenhouse",
      method: "success_message",
    },
  };
}

async function api(user, method, path, body) {
  const response = await fetch(root + "/v1/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + user.token,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json();
  assert.ok(payload.requestId);
  assert.equal(payload.ok, response.ok);
  return { status: response.status, ...payload };
}

function expect(reply, status, code) {
  assert.equal(
    reply.status,
    status,
    "Expected " +
      status +
      " got " +
      reply.status +
      " " +
      (reply.error?.code ?? ""),
  );
  assert.equal(reply.error?.code, code);
  return reply.data;
}

// FE-04 owns pending state. This adapter is only a test of the HTTP-to-client
// mapping. Simulate a lost POST reply and reconcile via a fresh GET.
async function exerciseProfileClient(user, profile) {
  let edit,
    cache,
    posts = 0;
  const repository = {
    check() {},
    cleanLegacyCopies() {},
    pending: () => edit,
    get: () => cache,
    checkpoint(value) {
      edit = value;
    },
    finish(token, record) {
      assert.equal(edit.token, token);
      cache = record;
      edit = undefined;
    },
    refresh(record) {
      cache = record;
    },
  };
  const apiForProfile = {
    async get() {
      const response = await api(user, "GET", "profile");
      if (
        response.status === 404 &&
        response.error.code === "PROFILE_NOT_FOUND"
      )
        return undefined;
      return expect(response, 200);
    },
    async create(body) {
      posts++;
      expect(await api(user, "POST", "profile", body), 201);
      throw new frontend.LocalError("OFFLINE");
    },
    async update(body) {
      const response = await api(user, "PUT", "profile", body);
      if (response.status === 409)
        throw new frontend.LocalError(response.error.code);
      return expect(response, 200);
    },
  };
  const client = new frontend.ProfileClient(repository, apiForProfile);
  assert.equal((await client.load()).saved, undefined);
  await client.dispatch("profile.checkpoint", {
    profile,
    token: null,
    base: null,
  });
  const { saved } = await client.dispatch("profile.create", {
    token: edit.token,
  });
  assert.equal(posts, 1);
  assert.equal(edit, undefined);
  assert.deepEqual(saved.profile, profile);
  assert.equal(saved.revision, 1);
  await client.dispatch("profile.checkpoint", {
    profile: { ...profile, profileName: "Pending edit" },
    token: null,
    base: 1,
  });
  const remote = expect(
    await api(user, "PUT", "profile", { profile, expectedRevision: 1 }),
    200,
  );
  const stale = await client.dispatch("profile.update", { token: edit.token });
  assert.equal(stale.conflict, true);
  assert.deepEqual(stale.saved, remote);
  assert.equal(stale.edit.profile.profileName, "Pending edit");
  console.log(
    "PASS FE-04 Profile Client recovered a lost create reply and kept a stale edit for review",
  );
  return remote;
}

// BE-01D. These inputs are also exercised through the Deno validator.
// Use the full ECMAScript WhiteSpace + LineTerminator set, including FEFF.
const whitespace =
  "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006" +
  "\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
const rejectedNames = ["\ufeff", " \t\ufeff\r\n ", whitespace];
const acceptedNames = [
  "Ordinary Name",
  "\ufeffValid Name\ufeff",
  whitespace + "界" + whitespace,
  "\u200b",
];
const rejectedSites = [
  "https://example.123/",
  "http://example.001.:80/",
  "https://company.test.9/path",
  "https://example.0x7f/",
  "https://example。１２３/",
  "https://example.%31%32%33/",
  "https://bad_host.example/",
  "http://-bad.example/",
  "https://bad-.example/",
  "https://.example/",
  "https://example.org../",
  "https://" + "a".repeat(64) + ".test/",
  "https://256.0.0.1/",
  "https://08.0.0.1/",
  "https://1.2.3.4.5/",
  "https://1.2.3.256/",
  "https://4294967296/",
  "http://[192.0.2.1]/",
  "https://[2001:db8::1/",
  "https://2001:db8::1/",
  "https://[::ffff:999.0.0.1]/",
  "http://example.test:65536/",
  "https://example.test/%zz",
];
// Deno rejects these before persistence. Node 24 can pass malformed
// ASCII-compatible encodings through new URL, so also check DB enforcement.
const malformedIdns = [
  "https://xn--a.example/",
  "https://xn--abc.example/",
  "https://xn--test.example/",
  "https://xn--3e.example/",
  "https://xn--x-x.example/",
  "https://xn--é.example/",
];
const acceptedSites = [
  "http://example.org",
  "https://Sub-Domain.example.org.:443/a?b=1#c",
  "https://123.example.test/",
  "https://shop.123abc/",
  "https://xn--bcher-kva.example/",
  "https://xn--fsqu00a.xn--0zwm56d/",
  "https://xn--mgbh0fb.example/",
  "https://xn--7a.example/",
  "https://xn--bcher-kva.example:8443/jobs",
  "https://bücher.example/",
  "https://例え.テスト/",
  "https://ex%61mple.org/",
  "https://example.org:000080/",
  "http://192.0.2.1:8080/path",
  "https://255.255.255.255/",
  "http://127.1/",
  "http://0x7f.0.0.1/",
  "https://[2001:db8::1]:443/",
  "https://[::ffff:192.0.2.128]/",
  "http://[::1]:80/",
];

function boundaryCases(base, names, sites) {
  return [
    ...names.map((profileName) => ({ ...base, profileName })),
    ...sites.map((url) => ({ ...base, websiteData: { websites: [url] } })),
  ];
}

// Run the same mutations against both public entry points. A owns revision 1,
// B has no profile yet, so neither uniqueness nor stale revisions can mask a failure.
async function verifyProfileWrites(pool, a, b, profile) {
  const invalid = [
    (p) => (p.owner = a.id),
    (p) => (p.profileName = "  "),
    (p) => delete p.contactData,
    (p) => (p.nameData.firstName = ""),
    (p) => (p.nameData.lastName = null),
    (p) => (p.nameData.preferredName = "yes"),
    (p) => (p.nameData.gender = ""),
    (p) => (p.addressData.country = {}),
    (p) => (p.addressData.ssn = ""),
    (p) => (p.contactData.phoneNumber = "x"),
    (p) => (p.contactData.email = "invalid"),
    (p) => (p.jobData = {}),
    (p) => (p.jobData[0] = null),
    (p) => (p.jobData[0].extra = "unexpected"),
    (p) => (p.jobData[0].jobTitle = ""),
    (p) => (p.jobData[1].company = "   "),
    (p) => (p.jobData[1].currentlyWorkHere = 1),
    (p) => (p.jobData[1].description = "data:application/pdf;base64,AA=="),
    (p) => (p.jobData[0].startDate = "2026-13"),
    (p) =>
      Object.assign(p.jobData[0], { startDate: "2026-06", endDate: "2025-01" }),
    (p) => (p.educationData[0].endDate = "2019"),
    (p) => (p.educationData[0].school = ""),
    (p) => (p.educationData[0].currentlyAttending = 0),
    (p) => (p.educationData[0].extra = {}),
    (p) => (p.languageData[0] = "English"),
    (p) => (p.languageData[0].language = ""),
    (p) => (p.languageData[0].fluent = "false"),
    (p) => (p.languageData[0].level = 1),
    (p) => (p.skillsData = [null]),
    (p) => (p.skillsData = Array(26).fill("skill")),
    (p) => (p.skillsData = ["JVBERi012345678"]),
    (p) => (p.websiteData.websites = [true]),
    (p) => (p.websiteData.websites = ["ftp://example.invalid"]),
    (p) => (p.websiteData.websites = ["https://a..b/"]),
    (p) => (p.websiteData.websites = ["https://example.invalid:70000/"]),
    (p) => (p.websiteData.websites = ["https://user:pass@example.invalid/"]),
    (p) => (p.websiteData.websites = ["http://[::ffff::]/"]),
    (p) => (p.websiteData.extra = []),
    (p) => (p.resumeData.resumeBase64 = "Zml4dHVyZQ=="),
    (p) => (p.resumeData.fileName = "UEsDB0123456789"),
    (p) => (p.resumeData.fileSize = -1),
    (p) => (p.resumeData.fileSize = 2 ** 53),
    (p) => (p.resumeData.fileSize = 1.5),
    (p) => (p.resumeData.bytes = [1, 2]),
    (p) => (p.employmentData.gender = "x"),
    (p) => (p.employmentData.ethnicity = "x"),
    (p) => (p.employmentData.disability = "x"),
  ];
  assert.equal(invalid.length, 47);
  const rejected = invalid.map((mutate) => {
    const bad = structuredClone(profile);
    mutate(bad);
    return bad;
  });
  rejected.push(...boundaryCases(profile, rejectedNames, rejectedSites));
  const common = rejected.length;
  rejected.push(...boundaryCases(profile, [], malformedIdns));
  for (const [i, bad] of rejected.entries()) {
    const label = "Rejected case " + (i + 1);
    // A SQL CHECK can also surface as HTTP 422. Check the API independently.
    for (const update of [false, true]) {
      const body = update
        ? { profile: bad, expectedRevision: 1 }
        : { profile: bad };
      if (i < common || globalThis.Deno?.version?.deno) {
        assert.throws(
          () => profileInput(body, update),
          { code: "INVALID_PROFILE" },
          label,
        );
      }
    }
    expect(
      await api(b, "POST", "profile", { profile: bad }),
      422,
      "INVALID_PROFILE",
    );
    expect(
      await api(a, "PUT", "profile", { profile: bad, expectedRevision: 1 }),
      422,
      "INVALID_PROFILE",
    );
    for (const [user, sql] of [
      [b, "select public.create_candidate_profile($1::jsonb)"],
      [a, "select public.update_candidate_profile(1,$1::jsonb)"],
    ]) {
      await assert.rejects(
        transaction(pool, "authenticated", user.claims, (client) =>
          client.query(sql, [bad]),
        ),
        { code: "23514", constraint: "candidate_profiles_valid_payload" },
        label,
      );
    }
  }
  assert.deepEqual(
    (
      await pool.query(
        "select user_id, revision::int from public.candidate_profiles",
      )
    ).rows,
    [{ user_id: a.id, revision: 1 }],
  );
  console.log(
    "PASS",
    invalid.length,
    "original +",
    rejected.length - invalid.length,
    "boundary rejections through API POST/PUT and authenticated create/update RPCs, no changes",
  );
}

async function verifyAcceptedWrites(pool, base, newCandidate) {
  const accepted = boundaryCases(base, acceptedNames, acceptedSites);
  for (const candidate of accepted) {
    // Separate owners allow a real creation and revision-checked update on
    // both paths. Check stored JSON as well as the response projection.
    const http = await newCandidate();
    const direct = await newCandidate();
    for (const update of [false, true]) {
      const body = update
        ? { profile: candidate, expectedRevision: 1 }
        : { profile: candidate };
      assert.deepEqual(profileInput(body, update).profile, candidate);
      const saved = expect(
        await api(http, update ? "PUT" : "POST", "profile", body),
        update ? 200 : 201,
      );
      assert.equal(saved.revision, update ? 2 : 1);
      assert.deepEqual(saved.profile, candidate);
      const sql = update
        ? "select * from public.update_candidate_profile(1,$1::jsonb)"
        : "select * from public.create_candidate_profile($1::jsonb)";
      const {
        rows: [row],
      } = await transaction(pool, "authenticated", direct.claims, (client) =>
        client.query(sql, [candidate]),
      );
      assert.equal(Number(row.revision), saved.revision);
      assert.equal(row.user_id, direct.id);
      assert.equal(row.display_name, candidate.profileName);
      assert.deepEqual(row.profile_data, saved.profile);
    }
    const retrieved = expect(await api(http, "GET", "profile"), 200);
    assert.deepEqual(retrieved.profile, candidate);
    assert.equal(retrieved.revision, 2);
  }
  console.log(
    "PASS",
    accepted.length,
    "valid names and websites on both write paths, exact round trips and revisions",
  );
}

async function run(pool, { identity }) {
  const admin = identity(),
    a = identity(),
    b = identity(),
    second = identity(a.id);
  const lease = (user) =>
    transaction(
      pool,
      "authenticated",
      user.claims,
      async (client) =>
        (await client.query("select public.acquire_account_session() as value"))
          .rows[0].value,
    );
  const change = (user, status, role = "user") =>
    transaction(pool, "owner", null, async (client) => {
      await client.query("select set_config('app.review_actor_id',$1,true)", [
        admin.id,
      ]);
      assert.equal(
        (
          await client.query(
            "update public.account_access set status=$1,role=$2 where user_id=$3",
            [status, role, user.id],
          )
        ).rowCount,
        1,
      );
    });
  for (const user of [a, b, admin]) {
    await pool.query(
      "insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",
      [user.id, user.id + "@example.invalid"],
    );
    assert.deepEqual(expect(await api(user, "GET", "me"), 200), {
      userId: user.id,
      accountStatus: "pending",
    });
  }
  const pa = profile("Alpha"),
    pb = profile("Beta");
  const post = (user, p) => api(user, "POST", "profile", { profile: p });
  const update = (p, expectedRevision) =>
    api(a, "PUT", "profile", { profile: p, expectedRevision });
  const get = (user, path) => api(user, "GET", path);
  const confirm = (user, job) => api(user, "POST", "applications/confirm", job);
  const initial = submission("Initial Company", "q0");
  expect(await post(a, pa), 403, "FORBIDDEN");
  expect(await get(a, "applications"), 403, "FORBIDDEN");
  await change(admin, "approved", "admin");
  await change(a, "approved");
  await change(b, "rejected");
  assert.equal(expect(await get(b, "me"), 200).accountStatus, "rejected");
  await change(b, "approved");
  assert.equal(expect(await get(a, "me"), 200).accountStatus, "approved");
  expect(await get(a, "profile"), 403, "FORBIDDEN");
  expect(await confirm(a, initial), 403, "FORBIDDEN");
  for (const user of [a, b, admin])
    assert.equal((await lease(user)).acquired, true);
  assert.equal((await lease(second)).reason, "already_in_use");
  expect(await get(admin, "profile"), 403, "FORBIDDEN");
  expect(await post(admin, pa), 403, "FORBIDDEN");
  expect(await get(second, "applications"), 403, "FORBIDDEN");
  expect(await get(a, "profile"), 404, "PROFILE_NOT_FOUND");
  expect(await update(pa, 1), 404, "PROFILE_NOT_FOUND");
  expect(await confirm(a, initial), 404, "PROFILE_NOT_FOUND");
  assert.deepEqual(expect(await get(a, "applications"), 200), []);
  console.log(
    "PASS pending, rejected, approved, admin, missing and competing lease, missing profile and empty list",
  );

  const created = expect(await post(a, pa), 201);
  assert.equal(created.revision, 1);
  assert.deepEqual(created.profile, pa);
  assert.deepEqual(created.studio, {});
  if (frontend) {
    assert.deepEqual(frontend.validate(structuredClone(created)), created);
    frontend.checkProfile(created.profile);
  }
  assert.equal(JSON.stringify(created.profile), JSON.stringify(pa));
  expect(await post(a, pb), 409, "PROFILE_ALREADY_EXISTS");
  await verifyProfileWrites(pool, a, b, pa);
  await verifyAcceptedWrites(pool, pa, async () => {
    const user = identity();
    await pool.query(
      "insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())",
      [user.id, user.id + "@example.invalid"],
    );
    await change(user, "approved");
    assert.equal((await lease(user)).acquired, true);
    return user;
  });
  const other = frontend
    ? await exerciseProfileClient(b, pb)
    : expect(await post(b, pb), 201);
  assert.notEqual(created.id, other.id);
  assert.deepEqual(expect(await get(a, "profile"), 200), created);
  assert.deepEqual(expect(await get(b, "profile"), 200), other);
  const writes = await Promise.all([
    update({ ...pa, profileName: "Change 1" }, 1),
    update({ ...pa, profileName: "Change 2" }, 1),
  ]);
  assert.deepEqual(writes.map((w) => w.status).sort(), [200, 409]);
  expect(
    writes.find((w) => w.status === 409),
    409,
    "REVISION_CONFLICT",
  );
  const winner = writes.find((w) => w.status === 200).data;
  assert.equal(winner.revision, 2);
  assert.equal(winner.id, created.id);
  expect(await update(pa, 1), 409, "REVISION_CONFLICT");
  assert.deepEqual(expect(await get(a, "profile"), 200), winner);
  const saved = await pool.query(
    "select profile_data from public.candidate_profiles where user_id=$1",
    [a.id],
  );
  assert.deepEqual(saved.rows[0].profile_data, winner.profile);
  assert.deepEqual(saved.rows[0].profile_data.resumeData, pa.resumeData);
  assert.deepEqual(expect(await get(b, "profile"), 200), other);
  console.log(
    "PASS FE-04 structured profile round trip, one profile per owner, concurrent revision check, stale retry and isolation",
  );

  const transport =
    frontend && new frontend.AppApiConfirmation(root, async () => a.token);
  const first = frontend
    ? await frontend.confirmApplication(transport, initial)
    : expect(await confirm(a, initial), 201);
  assert.deepEqual(expect(await confirm(a, initial), 200), first);
  const tracker = frontend
    ? new frontend.SupabaseApiAdapter(root, async () => a.token)
    : {
        applications: async () => expect(await get(a, "applications"), 200),
        application: async (id) =>
          expect(await get(a, "applications/" + id), 200),
      };
  assert.deepEqual(await tracker.applications(), [first]);
  assert.deepEqual(await tracker.application(first.id), first);
  assert.equal(first.description, initial.description);
  assert.equal(first.sourceUrl, initial.sourceUrl);
  assert.equal(first.applicationUrl, initial.applicationUrl);
  expect(
    await confirm(a, { ...initial, role: "Other" }),
    409,
    "IDEMPOTENCY_CONFLICT",
  );
  expect(
    await confirm(a, { ...initial, sourceQueueId: "q9" }),
    409,
    "DUPLICATE_COMPANY",
  );
  if (frontend) {
    assert.deepEqual(
      await frontend.confirmApplication(transport, initial),
      first,
    );
    await assert.rejects(
      frontend.confirmApplication(transport, { ...initial, role: "Other" }),
      {
        code: "IDEMPOTENCY_CONFLICT",
      },
    );
    await assert.rejects(
      frontend.confirmApplication(transport, {
        ...initial,
        sourceQueueId: "q9",
      }),
      {
        code: "DUPLICATE_COMPANY",
      },
    );
  }
  expect(await confirm(second, initial), 403, "FORBIDDEN");
  expect(await get(second, "applications/" + first.id), 403, "FORBIDDEN");
  expect(await get(b, "applications/" + first.id), 404, "NOT_FOUND");
  const otherApp = expect(await confirm(b, initial), 201);
  assert.notEqual(otherApp.id, first.id);
  expect(await get(a, "applications/" + otherApp.id), 404, "NOT_FOUND");
  assert.deepEqual(expect(await get(b, "applications"), 200), [otherApp]);
  console.log(
    "PASS snapshot, replay, conflict, duplicate, wrong lease and independent owner",
  );

  const same = submission("Repeated Example", "q1");
  const conflict = submission("Another Example", "q2");
  const pairs = [
    [same, same, 200, undefined],
    [conflict, { ...conflict, role: "Other" }, 409, "IDEMPOTENCY_CONFLICT"],
    [
      submission("North LLC", "q3"),
      submission("North Inc.", "q4"),
      409,
      "DUPLICATE_COMPANY",
    ],
  ];
  for (const [one, two, status, code] of pairs) {
    const replies = await Promise.all([confirm(a, one), confirm(a, two)]);
    const fresh = expect(
      replies.find((r) => r.status === 201),
      201,
    );
    const replay = expect(
      replies.find((r) => r.status !== 201),
      status,
      code,
    );
    if (replay) assert.deepEqual(replay, fresh);
    const counted = await pool.query(
      `select count(*)::int as applications,count(e.id)::int as events
      from public.application_records a left join public.record_events e
      on e.user_id=a.user_id and e.record_id=a.id and e.event_type='submission_confirmed'
      where a.user_id=$1 and a.source_queue_id in ($2,$3)`,
      [a.id, one.sourceQueueId, two.sourceQueueId],
    );
    assert.deepEqual(counted.rows[0], { applications: 1, events: 1 });
  }
  const history = await tracker.applications();
  assert.equal(history.length, 4);
  assert.deepEqual(
    history,
    expect(await get(a, "applications?status=applied"), 200),
  );
  assert.equal(history.at(-1).id, first.id);
  assert.equal(new Set(history.map((r) => r.id)).size, 4);
  console.log(
    "PASS three concurrent confirmation pairs, exactly one row and event per pair, complete capped result and status filter",
  );

  await pool.query(
    "update public.application_records set deleted_at=now() where id=$1",
    [first.id],
  );
  await pool.query(
    "update public.application_records set status='archived' where user_id=$1 and source_queue_id=$2",
    [a.id, same.sourceQueueId],
  );
  assert.equal((await tracker.applications()).length, 2);
  expect(await get(a, "applications/" + first.id), 404, "NOT_FOUND");
  for (const job of [initial, same]) {
    const original = history.find(
      (row) => row.sourceQueueId === job.sourceQueueId,
    );
    const snapshot = async () =>
      (
        await pool.query(
          `select r.id, r.status, r.deleted_at, r.revision,
       (select count(*)::int from public.record_events e where e.user_id=r.user_id and e.record_id=r.id) as events
       from public.application_records r where r.user_id=$1 and r.source_queue_id=$2`,
          [a.id, job.sourceQueueId],
        )
      ).rows;
    const before = await snapshot();
    assert.equal(before.length, 1);
    assert.equal(before[0].events, 1);
    assert.equal(before[0].status, job === initial ? "applied" : "archived");
    assert.equal(!!before[0].deleted_at, job === initial);
    const [one, two, changed, duplicate] = await Promise.all([
      confirm(a, job),
      confirm(a, job),
      confirm(a, { ...job, role: "Changed" }),
      confirm(a, {
        ...job,
        company: job.company + " LLC",
        sourceQueueId: "retry",
      }),
    ]);
    assert.deepEqual(expect(one, 200), original);
    assert.deepEqual(expect(two, 200), original);
    if (frontend)
      assert.deepEqual(
        await frontend.confirmApplication(transport, job),
        original,
      );
    expect(changed, 409, "IDEMPOTENCY_CONFLICT");
    expect(duplicate, 409, "DUPLICATE_COMPANY");
    assert.deepEqual(await snapshot(), before);
    expect(await get(a, "applications/" + original.id), 404, "NOT_FOUND");
  }
  assert.equal((await tracker.applications()).length, 2);
  console.log(
    "PASS concurrent archived and soft-deleted retries match original receipt without restoring, revising or creating events",
  );
  await change(a, "suspended");
  assert.equal(expect(await get(a, "me"), 200).accountStatus, "suspended");
  expect(await get(a, "profile"), 403, "FORBIDDEN");
  expect(await update(pa, 2), 403, "FORBIDDEN");
  expect(await confirm(a, initial), 403, "FORBIDDEN");
  await pool.query(
    "update private.account_sessions set expires_at=now()-interval '1 minute' where user_id=$1",
    [b.id],
  );
  expect(await get(b, "profile"), 403, "FORBIDDEN");
  expect(await get(b, "applications"), 403, "FORBIDDEN");
  expect(await get(b, "applications/" + otherApp.id), 403, "FORBIDDEN");
  if (frontend) {
    const expired = new frontend.SupabaseApiAdapter(root, async () => b.token);
    await assert.rejects(expired.application(otherApp.id), {
      code: "FORBIDDEN",
    });
    const invalid = new frontend.SupabaseApiAdapter(
      root,
      async () => "invalid",
    );
    await assert.rejects(invalid.application(otherApp.id), {
      code: "UNAUTHORIZED",
    });
    console.log(
      "PASS real FE-04/08/09 clients including authentication and lease failures",
    );
  }
  expect(await confirm(b, initial), 403, "FORBIDDEN");
  console.log(
    "PASS hidden archived and soft-deleted rows still reserve companies, suspension and expiry enforced",
  );
}

await withDatabase((pool) => localApi(pool, (fixtures) => run(pool, fixtures)));
console.log("PASS disposable PostgreSQL stopped and removed");
