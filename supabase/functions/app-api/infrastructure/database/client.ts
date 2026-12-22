import type { VerifiedContext } from "../../shared/auth.ts";
import { ApiError, forbidden, unavailable } from "../../shared/errors.ts";
import { isObject } from "../../shared/validation.ts";

type Relation = "account_access" | "profiles" | "candidate_profiles" | "application_records";
type Operation =
  | "rpc/create_candidate_profile"
  | "rpc/update_candidate_profile"
  | "rpc/confirm_job_submission";
type Row = Record<string, unknown>;

function databaseError(path: Relation | Operation, status: number, body: unknown): never {
  const confirmation = path === "rpc/confirm_job_submission";
  if (status === 401 && !confirmation) {
    throw new ApiError(401, "UNAUTHORIZED", "Invalid access token.");
  }
  if (!isObject(body)) unavailable();
  const { code, message } = body;
  if (code === "42501" || code === "28000") forbidden();
  if (code === "P0002" && path.startsWith("rpc/")) {
    throw new ApiError(404, "PROFILE_NOT_FOUND", "Candidate profile was not found.");
  }
  if (confirmation) {
    if (code === "23505" && message === "DUPLICATE_COMPANY") {
      throw new ApiError(409, "DUPLICATE_COMPANY", "An application for this company already exists.");
    }
    if (code === "PT409" && message === "IDEMPOTENCY_CONFLICT") {
      throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "This queue ID has a different submission.");
    }
  } else if (
    path === "rpc/create_candidate_profile" && code === "23505" && message === "PROFILE_ALREADY_EXISTS"
  ) {
    throw new ApiError(409, "PROFILE_ALREADY_EXISTS", "A candidate profile already exists.");
  } else if (path === "rpc/update_candidate_profile" && code === "PT409" && message === "REVISION_CONFLICT") {
    throw new ApiError(409, "REVISION_CONFLICT", "Reload the latest profile before saving changes.");
  }
  if (path.startsWith("rpc/") && ["22023", "23514", "23502", "22P05"].includes(String(code))) {
    if (confirmation) {
      throw new ApiError(422, "INVALID_SUBMISSION", "Check the job and submission confirmation.");
    }
    throw new ApiError(422, "INVALID_PROFILE", "Check the candidate profile.");
  }
  unavailable();
}

// No generic privileged client. Only this fixed RPC can select the service key.
export function database(context: VerifiedContext) {
  const { baseUrl, userId, sessionId, token, anonKey } = context;
  async function send(
    path: Relation | Operation,
    query: Record<string, string>,
    args?: object,
    count = false,
  ) {
    const url = new URL("/rest/v1/" + path, baseUrl);
    url.search = new URLSearchParams(query).toString();
    const privileged = path === "rpc/confirm_job_submission";
    const key = privileged ? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") : anonKey;
    if (!key) unavailable();
    const response = await fetch(url, {
      method: args ? "POST" : "GET",
      headers: {
        apikey: key,
        Authorization: "Bearer " + (privileged ? key : token),
        Accept: "application/json",
        ...(args ? { "Content-Type": "application/json" } : {}),
        ...(count ? { Prefer: "count=exact" } : {}),
      },
      body: args ? JSON.stringify(args) : undefined,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    }).catch(unavailable);
    const data: unknown = await response.json().catch(unavailable);
    if (!response.ok) databaseError(path, response.status, data);
    return { data, range: response.headers.get("Content-Range"), partial: response.status === 206 };
  }

  async function select(table: Relation, columns: string, filters: Record<string, string> = {}) {
    const owner = table === "profiles" ? "id" : "user_id";
    const history = table === "application_records" && !filters.id;
    const rows: Row[] = [];
    let total: number | undefined;
    // Supabase can cap a Data API response. Complete the single public list
    // internally or report an error instead of returning incomplete history.
    for (;;) {
      const query: Record<string, string> = { select: columns, ...filters, [owner]: "eq." + userId };
      if (rows.length) query.offset = String(rows.length);
      const { data, range, partial } = await send(table, query, undefined, history);
      if (!Array.isArray(data)) unavailable();
      const start = rows.length;
      for (const row of data) {
        if (!isObject(row) || row[owner] !== userId) unavailable();
        rows.push(row);
      }
      if (!history) {
        if (partial || rows.length > 1) unavailable();
        return rows;
      }
      if (range === "*/0" && !rows.length) return rows;
      const match = range?.match(/^(\d+)-(\d+)\/(\d+)$/);
      if (!match || !data.length || Number(match[1]) !== start || Number(match[2]) !== rows.length - 1) {
        unavailable();
      }
      total ??= Number(match[3]);
      if (!Number.isSafeInteger(total) || total !== Number(match[3]) || rows.length > total) unavailable();
      if (rows.length === total) return rows;
    }
  }

  return {
    userId,
    select,
    async saveProfile(profile: object, expectedRevision?: number) {
      const { data } = expectedRevision === undefined
        ? await send("rpc/create_candidate_profile", {}, { p_profile: profile })
        : await send("rpc/update_candidate_profile", {}, {
          p_expected_revision: expectedRevision,
          p_profile: profile,
        });
      // A single composite result can be represented as a row or a singleton set.
      const row = Array.isArray(data) && data.length === 1 ? data[0] : data;
      if (!isObject(row) || row.user_id !== userId) unavailable();
      return row;
    },
    async confirm(submission: object) {
      const { data } = await send("rpc/confirm_job_submission", {}, {
        p_user_id: userId,
        p_session_id: sessionId,
        p_submission: submission,
      });
      return data;
    },
  };
}

export type Database = ReturnType<typeof database>;
