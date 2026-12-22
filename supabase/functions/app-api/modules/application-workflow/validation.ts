import type { Application } from "../../../../../shared/contracts/application/index.ts";
import { ApiError, unavailable } from "../../shared/errors.ts";
import { exact, present, text, utc, validJobUrl } from "../../shared/validation.ts";

type Submission = Omit<Application, "id" | "createdAt" | "status">;
const snapshot =
  "sourceQueueId company role salary description sourceUrl applicationUrl submissionConfirmation";
const methods = new Set(["provider_confirmation", "confirmation_page", "success_message"]);

function check(value: Record<string, unknown>): asserts value is Record<string, unknown> & Submission {
  const proof = value.submissionConfirmation;
  // Two colons and one comma add three spaces in PostgreSQL's jsonb::text size check.
  if (
    !present(value.sourceQueueId) || /\s/.test(value.sourceQueueId) || !present(value.company) ||
    !present(value.role) || !present(value.description) || !text(value.salary) ||
    !exact(proof, "provider method") || !present(proof.provider) || !text(proof.method) ||
    !methods.has(proof.method) || new TextEncoder().encode(JSON.stringify(proof)).length + 3 > 4096
  ) {
    throw new ApiError(422, "INVALID_SUBMISSION", "Check the job and submission confirmation.");
  }
  if (!validJobUrl(value.sourceUrl) || !validJobUrl(value.applicationUrl)) {
    throw new ApiError(422, "INVALID_URL", "Both URLs must be valid HTTP or HTTPS URLs.");
  }
}

export function submission(input: unknown): Submission {
  if (!exact(input, snapshot)) throw new ApiError(422, "INVALID_SUBMISSION", "Unexpected submission fields.");
  check(input);
  return input;
}

// The confirmation RPC returns the current row. A replay acknowledges the
// original submission, even if its lifecycle status has since changed.
// List/detail and first writes still accept only the MVP applied status.
const laterStatuses = new Set(["screen", "interview", "offer", "rejected", "archived"]);
export function application(value: unknown, replayed = false): Application {
  if (
    !exact(value, snapshot + " id createdAt status") || !present(value.id) ||
    (value.status !== "applied" && !(replayed && text(value.status) && laterStatuses.has(value.status)))
  ) unavailable();
  try {
    check(value);
  } catch {
    unavailable();
  }
  return { ...value, id: value.id, status: "applied", createdAt: utc(value.createdAt) };
}

export function matches(input: Submission, saved: Application): boolean {
  const { submissionConfirmation, ...job } = input;
  return (Object.keys(job) as (keyof typeof job)[]).every((key) => job[key] === saved[key]) &&
    submissionConfirmation.provider === saved.submissionConfirmation.provider &&
    submissionConfirmation.method === saved.submissionConfirmation.method;
}
