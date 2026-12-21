import { verifyCandidate } from "../shared/auth.ts";
import { failure, notImplemented } from "../shared/errors.ts";
import { json } from "../shared/response.ts";
import { validJobUrl } from "../shared/validation.ts";

const submissionFields = new Set([
  "sourceQueueId",
  "company",
  "role",
  "description",
  "salary",
  "sourceUrl",
  "applicationUrl",
  "submissionConfirmation",
]);

function unavailable(requestId: string): Response {
  return json({
    ok: false,
    requestId,
    error: {
      code: "SERVICE_UNAVAILABLE",
      message: "Confirmation is temporarily unavailable.",
      retryable: true,
    },
  }, 503);
}

async function confirmSubmission(requestId: string, request: Request, token: string): Promise<Response> {
  const baseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!baseUrl || !anonKey || !serviceKey) return unavailable(requestId);

  try {
    const candidate = await verifyCandidate(token, baseUrl, anonKey);
    if (!candidate) return failure(requestId, 401, "UNAUTHORIZED", "Invalid access token.");

    let submission;
    try {
      submission = await request.json();
    } catch {
      return failure(requestId, 400, "INVALID_JSON", "A JSON submission is required.");
    }
    if (
      !submission || typeof submission !== "object" || Array.isArray(submission) ||
      Object.keys(submission).some((field) => !submissionFields.has(field))
    ) {
      return failure(requestId, 422, "INVALID_SUBMISSION", "Unexpected submission fields.");
    }
    if (!validJobUrl(submission.sourceUrl) || !validJobUrl(submission.applicationUrl)) {
      return failure(requestId, 422, "INVALID_URL", "Both URLs must be valid HTTP or HTTPS URLs.");
    }

    const response = await fetch(new URL("/rest/v1/rpc/confirm_job_submission", baseUrl), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_user_id: candidate.userId,
        p_session_id: candidate.sessionId,
        p_submission: submission,
      }),
    });
    const result = await response.json();
    if (response.ok) {
      if (typeof result?.replayed !== "boolean" || !result.application?.id) return unavailable(requestId);
      return json({ ok: true, requestId, data: result.application }, result.replayed ? 200 : 201);
    }

    // Only known domain errors cross the API boundary.
    if (result?.code === "23505" && result.message === "DUPLICATE_COMPANY") {
      return failure(requestId, 409, "DUPLICATE_COMPANY", "An application for this company already exists.");
    }
    if (result?.code === "PT409" && result.message === "IDEMPOTENCY_CONFLICT") {
      return failure(requestId, 409, "IDEMPOTENCY_CONFLICT", "This queue ID has a different submission.");
    }
    if (result?.code === "42501") {
      return failure(requestId, 403, "FORBIDDEN", "An approved candidate and active session are required.");
    }
    if (result?.code === "P0002") {
      return failure(requestId, 404, "PROFILE_NOT_FOUND", "Candidate profile was not found.");
    }
    if (["22023", "23514", "23502"].includes(result?.code)) {
      return failure(requestId, 422, "INVALID_SUBMISSION", "Check the job and submission confirmation.");
    }
    return unavailable(requestId);
  } catch {
    return unavailable(requestId);
  }
}

export const applicationRoutes = [
  { method: "POST", path: /^\/v1\/applications\/confirm$/, handle: confirmSubmission },
  { method: "GET", path: /^\/v1\/applications$/, handle: notImplemented },
  { method: "GET", path: /^\/v1\/applications\/(?!confirm$)[^/]+$/, handle: notImplemented },
];
