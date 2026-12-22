import type { Database } from "../infrastructure/database/client.ts";
import {
  confirmSubmission,
  getApplication,
  listApplications,
} from "../modules/application-workflow/service.ts";
import { success } from "../shared/response.ts";
import { apiPath, readJson } from "../shared/validation.ts";

async function confirm(requestId: string, request: Request, db: Database) {
  const { saved, replayed } = await confirmSubmission(db, await readJson(request));
  return success(requestId, saved, replayed ? 200 : 201);
}

async function list(requestId: string, request: Request, db: Database) {
  const status = new URL(request.url).searchParams.get("status");
  return success(requestId, await listApplications(db, status));
}

async function detail(requestId: string, request: Request, db: Database) {
  const id = apiPath(request.url).split("/").at(-1)!;
  return success(requestId, await getApplication(db, id));
}

export const applicationRoutes = [
  { method: "POST", path: /^\/v1\/applications\/confirm$/, handle: confirm },
  { method: "GET", path: /^\/v1\/applications$/, handle: list },
  { method: "GET", path: /^\/v1\/applications\/(?!confirm$)[^/]+$/, handle: detail },
];
