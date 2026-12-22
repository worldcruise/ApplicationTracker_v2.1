import type { CandidateProfileRecord } from "../../../../../shared/contracts/candidate-profile/index.ts";
import type { Database } from "../../infrastructure/database/client.ts";
import { ApiError, unavailable } from "../../shared/errors.ts";
import { present, utc } from "../../shared/validation.ts";
import { requireCandidate, verifyEmptyRead } from "../identity/service.ts";
import { profileInput, revision, storedProfile } from "./validation.ts";

function record(row: Record<string, unknown>): CandidateProfileRecord {
  if (!present(row.id)) unavailable();
  try {
    return {
      id: row.id,
      profile: storedProfile(row.profile_data),
      studio: {},
      revision: revision(row.revision),
      createdAt: utc(row.created_at),
      updatedAt: utc(row.updated_at),
    };
  } catch {
    // An unreadable stored record is never a new or partially populated profile.
    unavailable();
  }
}

export async function getProfile(db: Database) {
  await requireCandidate(db);
  const [row] = await db.select(
    "candidate_profiles",
    "id,user_id,profile_data,revision,created_at,updated_at",
  );
  if (!row) {
    await verifyEmptyRead(db);
    throw new ApiError(404, "PROFILE_NOT_FOUND", "Candidate profile was not found.");
  }
  return record(row);
}

export async function saveProfile(db: Database, body: unknown, update: boolean) {
  const { profile, expectedRevision } = profileInput(body, update);
  // Both RPCs lock account and lease rows. The update compares the revision in SQL.
  const saved = record(await db.saveProfile(profile, expectedRevision));
  if (
    saved.revision !== (expectedRevision ?? 0) + 1 ||
    JSON.stringify(saved.profile) !== JSON.stringify(profile)
  ) unavailable();
  return saved;
}
