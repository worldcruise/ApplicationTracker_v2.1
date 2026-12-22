import type { Database } from "../../infrastructure/database/client.ts";
import { forbidden, unavailable } from "../../shared/errors.ts";

async function ownAccess(db: Database) {
  const [account] = await db.select("account_access", "user_id,status,role");
  if (!account) forbidden();
  const { status, role } = account;
  if (
    (status !== "pending" && status !== "approved" && status !== "rejected" && status !== "suspended") ||
    (role !== "user" && role !== "admin")
  ) unavailable();
  return { status, role };
}

export async function identity(db: Database) {
  // This is the one read allowed before the worker acquires a lease.
  return { userId: db.userId, accountStatus: (await ownAccess(db)).status };
}

export async function requireCandidate(db: Database) {
  const { status, role } = await ownAccess(db);
  if (status !== "approved" || role !== "user") forbidden();
}

// Protected rows already require a live lease under RLS. On an empty read,
// distinguish absence from RLS hiding everything. Registration provisions
// profiles.id and its restrictive policy checks approval and this JWT's lease.
export async function verifyEmptyRead(db: Database) {
  if (!(await db.select("profiles", "id")).length) forbidden();
}
