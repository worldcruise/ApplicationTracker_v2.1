import type { Database } from "../infrastructure/database/client.ts";
import { getProfile, saveProfile } from "../modules/candidate-profile/service.ts";
import { success } from "../shared/response.ts";
import { readJson } from "../shared/validation.ts";

async function read(requestId: string, _request: Request, db: Database) {
  return success(requestId, await getProfile(db));
}

async function write(requestId: string, request: Request, db: Database) {
  const update = request.method === "PUT";
  const data = await saveProfile(db, await readJson(request), update);
  return success(requestId, data, update ? 200 : 201);
}

export const profileRoutes = [
  { method: "GET", path: /^\/v1\/profile$/, handle: read },
  { method: "POST", path: /^\/v1\/profile$/, handle: write },
  { method: "PUT", path: /^\/v1\/profile$/, handle: write },
];
