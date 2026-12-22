import type { Database } from "../../infrastructure/database/client.ts";
import { ApiError, unavailable } from "../../shared/errors.ts";
import { isObject } from "../../shared/validation.ts";
import { requireCandidate, verifyEmptyRead } from "../identity/service.ts";
import { application, matches, submission } from "./validation.ts";

const columns =
  "id,user_id,source_queue_id,company,role,salary,description,url,application_url,status,created_at,submission_confirmation";

async function read(db: Database, id?: string) {
  await requireCandidate(db);
  const rows = await db.select("application_records", columns, {
    status: "eq.applied",
    deleted_at: "is.null",
    order: "created_at.desc,id.asc",
    ...(id ? { id: "eq." + id } : {}),
  });
  if (!rows.length) await verifyEmptyRead(db);
  const seen = new Set<string>();
  return rows.map((row) => {
    const result = application({
      id: row.id,
      sourceQueueId: row.source_queue_id,
      company: row.company,
      role: row.role,
      salary: row.salary,
      description: row.description,
      sourceUrl: row.url,
      applicationUrl: row.application_url,
      status: row.status,
      createdAt: row.created_at,
      submissionConfirmation: row.submission_confirmation,
    });
    if ((id && id !== result.id) || seen.has(result.id)) unavailable();
    seen.add(result.id);
    return result;
  });
}

export function listApplications(db: Database, status: string | null) {
  // The shared Application contract currently exposes only the applied status.
  if (status !== null && status !== "applied") {
    throw new ApiError(422, "INVALID_STATUS", "Unsupported application status.");
  }
  return read(db);
}

export async function getApplication(db: Database, segment: string) {
  const missing = new ApiError(404, "NOT_FOUND", "Application was not found.");
  if (!/^[a-zA-Z0-9_-]+$/.test(segment)) throw missing;
  const [row] = await read(db, segment);
  if (!row) throw missing;
  return row;
}

export async function confirmSubmission(db: Database, body: unknown) {
  const input = submission(body);
  // One RPC owns approval, lease, ownership, both unique keys and the event.
  const receipt = await db.confirm(input);
  if (!isObject(receipt) || typeof receipt.replayed !== "boolean") unavailable();
  const saved = application(receipt.application, receipt.replayed);
  if (!matches(input, saved)) unavailable();
  return { saved, replayed: receipt.replayed };
}
