import { identity } from "../modules/identity/service.ts";
import type { Database } from "../infrastructure/database/client.ts";
import { success } from "../shared/response.ts";

async function me(requestId: string, _request: Request, db: Database) {
  return success(requestId, await identity(db));
}

export const identityRoutes = [
  { method: "GET", path: /^\/v1\/me$/, handle: me },
];
