import type { Application } from "../../../../shared/contracts/application";
import { ensure, LocalError } from "../storage/database";
import { date, exact, object, strings } from "../storage/validation";
import { reportAccessFailure } from "./session-access";
import { webUrl } from "../../modules/job-extractor/job-normalizer";

export interface ApplicationApi {
  applications(): Promise<Application[]>;
  application(id: string): Promise<Application>;
}
function checked(value: unknown): Application {
  ensure(
    object(value) &&
      strings(
        value,
        "id sourceQueueId company role salary description sourceUrl applicationUrl createdAt status",
      ),
    "BAD_HISTORY",
  );
  const row = value as unknown as Application;
  const proof = row.submissionConfirmation;
  ensure(
    row.id.trim() &&
      row.sourceQueueId.trim() &&
      row.company.trim() &&
      row.role.trim() &&
      row.status === "applied" &&
      date(row.createdAt) &&
      webUrl(row.sourceUrl) &&
      webUrl(row.applicationUrl) &&
      exact(proof, "provider method") &&
      strings(proof, "provider method") &&
      proof.provider.trim() &&
      [
        "provider_confirmation",
        "success_message",
        "confirmation_page",
      ].includes(proof.method),
    "BAD_HISTORY",
  );
  // Project only the approved fields, with a stable order for duplicate comparison.
  return {
    id: row.id,
    sourceQueueId: row.sourceQueueId,
    company: row.company,
    role: row.role,
    salary: row.salary,
    description: row.description,
    sourceUrl: row.sourceUrl,
    applicationUrl: row.applicationUrl,
    status: row.status,
    createdAt: row.createdAt,
    submissionConfirmation: { provider: proof.provider, method: proof.method },
  };
}
export function historyRows(value: unknown): Application[] {
  ensure(Array.isArray(value), "BAD_HISTORY");
  const rows = new Map<string, Application>(),
    sources = new Map<string, string>();
  for (const raw of value) {
    const row = checked(raw);
    const prior = rows.get(row.id),
      source = sources.get(row.sourceQueueId);
    // Only exact replays collapse. Conflicting snapshots require a fresh read.
    ensure(
      (!prior || JSON.stringify(prior) === JSON.stringify(row)) &&
        (!source || source === row.id),
      "BAD_HISTORY",
    );
    if (!prior) {
      rows.set(row.id, row);
      sources.set(row.sourceQueueId, row.id);
    }
  }
  return Array.from(rows.values()).sort(
    (a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
      a.id.localeCompare(b.id),
  );
}
function detail(value: unknown, id: string) {
  const row = checked(value);
  ensure(row.id === id, "NOT_FOUND");
  return row;
}

// Authenticated read transport for the existing app-api routes. Supplied
// only at backend composition time. No credentials are owned by a view.
export class SupabaseApiAdapter implements ApplicationApi {
  constructor(
    private readonly root: string,
    private readonly candidateToken: () => Promise<string>,
  ) {}
  private async read(id?: string) {
    const root = new URL(this.root);
    ensure(
      root.protocol === "https:" &&
        !root.username &&
        !root.password &&
        !root.hash &&
        !root.search &&
        root.pathname.endsWith("/app-api"),
      "INVALID_ENDPOINT",
    );
    const token = await this.candidateToken();
    ensure(token, "UNAUTHORIZED");
    if (id !== undefined)
      ensure(
        id.trim() &&
          id !== "." &&
          id !== ".." &&
          id !== "confirm" &&
          !/[\/\\]/.test(id),
        "NOT_FOUND",
      );
    const url =
      root.href +
      "/v1/applications" +
      (id === undefined ? "" : "/" + encodeURIComponent(id));
    const result = await fetch(url, {
      method: "GET",
      headers: { Authorization: "Bearer " + token, Accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    }).catch(() => {
      throw new LocalError("OFFLINE");
    });
    if (result.status === 501) throw new LocalError("NOT_IMPLEMENTED");
    if (result.status === 401) throw new LocalError("UNAUTHORIZED");
    if (result.status === 403) throw new LocalError("FORBIDDEN");
    if (result.status === 404 && id !== undefined)
      throw new LocalError("NOT_FOUND");
    ensure(result.status === 200, "HISTORY_FAILED");
    const body: unknown = await result.json().catch(() => null);
    ensure(
      object(body) &&
        body.ok === true &&
        typeof body.requestId === "string" &&
        body.requestId.trim(),
      "BAD_HISTORY",
    );
    return body.data;
  }
  async applications() {
    return historyRows(await this.read());
  }
  async application(id: string) {
    return detail(await this.read(id), id);
  }
}

// The worker supplies the current validated lease scope. An expired or
// replaced scope cannot deliver its asynchronous response to another user.
export class ApplicationClient {
  constructor(
    private api: ApplicationApi,
    private current: () => object,
  ) {}
  private async read<T>(request: () => Promise<T>) {
    const scope = this.current();
    try {
      const result = await request();
      ensure(scope === this.current(), "ACCESS_DENIED");
      return result;
    } catch (error) {
      ensure(scope === this.current(), "ACCESS_DENIED");
      if (
        error instanceof LocalError &&
        (error.code === "UNAUTHORIZED" || error.code === "FORBIDDEN")
      ) {
        await reportAccessFailure(scope, error.code);
      }
      throw error;
    }
  }
  list() {
    return this.read(() => this.api.applications());
  }
  get(id: string) {
    return this.read(async () => detail(await this.api.application(id), id));
  }
}
