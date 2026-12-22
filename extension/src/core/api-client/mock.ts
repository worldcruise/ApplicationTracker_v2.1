import { historyRows, type ApplicationApi } from "./applications";
import type { ConfirmationApi } from "./confirmation";
import {
  identical,
  type Confirmation,
} from "../../modules/submission-tracker/submission-validator";
import { companyKey } from "../company-normalizer";
import type { Application } from "../../../../shared/contracts/application";
import type { StorageArea } from "../messaging/shell";
import type { ProfileRepository } from "../../modules/candidate-profile/profile-repository";
import type { CandidateProfile } from "../../../../shared/contracts/candidate-profile";
import { LocalError } from "../storage/database";

type Status = "signed-out" | "approved" | "pending" | "suspended" | "rejected";
type Lease =
  | { acquired: true; expires_at: string }
  | { acquired: false; reason: "already_in_use" };
export interface SessionApi {
  readonly candidateId: string;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  account(): Promise<Status>;
  acquire(): Promise<Lease>;
  heartbeat(): Promise<boolean>;
  release(): Promise<boolean>;
}
export class Unimplemented extends Error {}
type Scenario = Status | "another" | "offline" | "expired" | "501" | "error";
const leaseMs = 10 * 60_000;

// Only the development composition supplies this adapter. Fixtures contain no credentials.
export class MockApiAdapter
  implements SessionApi, ConfirmationApi, ApplicationApi
{
  // Simulate the app-api HTTP boundary with the existing development fixtures.
  // Serialize the idempotency check and commit for concurrent tabs.
  async postConfirmation(
    path: "/v1/applications/confirm",
    input: Confirmation,
  ) {
    if (path !== "/v1/applications/confirm")
      throw new LocalError("INVALID_ENDPOINT");
    return navigator.locks.request(
      "mock-confirm-" + this.candidateId,
      async () => {
        const mode = (await this.fixtures.get("mockConfirmation"))
          .mockConfirmation;
        const requestId = crypto.randomUUID();
        const fail = (code: string, status: number) =>
          Response.json({ ok: false, requestId, error: { code } }, { status });
        if (mode === "501") return fail("NOT_IMPLEMENTED", 501);
        if (mode === "offline") throw new TypeError("Offline");
        if (mode === "conflict") return fail("IDEMPOTENCY_CONFLICT", 409);
        if (mode === "duplicate") return fail("DUPLICATE_COMPANY", 409);
        const rows = await this.applications();
        const prior = rows.find(
          (row) => row.sourceQueueId === input.sourceQueueId,
        );
        if (prior) {
          if (!identical(input, prior))
            return fail("IDEMPOTENCY_CONFLICT", 409);
          return Response.json(
            { ok: true, requestId, data: prior },
            { status: 200 },
          );
        }
        if (
          rows.some(
            (row) => companyKey(row.company) === companyKey(input.company),
          )
        )
          return fail("DUPLICATE_COMPANY", 409);
        const data: Application = {
          ...input,
          status: "applied",
          id: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
        };
        await this.fixtures.set({ [this.applicationKey]: [data, ...rows] });
        if (mode === "lost") throw new TypeError("Acknowledgment lost");
        return Response.json({ ok: true, requestId, data }, { status: 201 });
      },
    );
  }
  // Preserve the original demo fixture key. Separate test accounts have
  // independent histories, including confirmations written through FE-08.
  private get applicationKey() {
    return this.candidateId === "mock:jordan-lee"
      ? "mockApplications"
      : "mockApplications." + this.candidateId;
  }
  private async history(detail: boolean) {
    const scenario =
      (detail
        ? (await this.fixtures.get("mockDetail")).mockDetail
        : undefined) ?? (await this.fixtures.get("mockHistory")).mockHistory;
    if (scenario === "501") throw new LocalError("NOT_IMPLEMENTED");
    if (scenario === "offline" || scenario === "error")
      throw new LocalError("OFFLINE");
    if (scenario === "401") throw new LocalError("UNAUTHORIZED");
    if (scenario === "403") throw new LocalError("FORBIDDEN");
    if (scenario === "missing" && detail) throw new LocalError("NOT_FOUND");
    const key = this.applicationKey;
    const rows = (await this.fixtures.get(key))[key];
    if (scenario === "slow") await new Promise((done) => setTimeout(done, 850));
    return rows === undefined ? [] : historyRows(rows);
  }
  applications() {
    return this.history(false);
  }
  async application(id: string) {
    const row = (await this.history(true)).find((r) => r.id === id);
    if (!row) throw new LocalError("NOT_FOUND");
    return row;
  }
  profileApi(repo: ProfileRepository) {
    const check = async () => {
      const mode = (await this.fixtures.get("mockProfile")).mockProfile;
      if (mode === "501") throw new LocalError("NOT_IMPLEMENTED");
      if (mode === "offline") throw new LocalError("OFFLINE");
      if (mode === "error") throw new LocalError("FAILED");
      repo.check();
    };
    return {
      get: async () => {
        await check();
        return repo.mockRecord();
      },
      create: async ({ profile }: { profile: CandidateProfile }) => {
        await check();
        return repo.mockCommit(profile, null);
      },
      update: async ({
        profile,
        expectedRevision,
      }: {
        profile: CandidateProfile;
        expectedRevision: number;
      }) => {
        await check();
        return repo.mockCommit(profile, expectedRevision);
      },
    };
  }
  constructor(
    private storage: StorageArea,
    private fixtures: StorageArea,
    readonly candidateId = "mock:jordan-lee",
  ) {}
  private async scenario(): Promise<Scenario> {
    const mode = (await this.fixtures.get("mockScenario")).mockScenario as
      Scenario | undefined;
    if (mode === "501") throw new Unimplemented();
    if (mode === "offline") throw new TypeError("Offline");
    if (mode === "error") throw new Error("Fixture failure");
    return mode ?? "approved";
  }
  async signIn() {
    await new Promise((resolve) => setTimeout(resolve, 350));
    await this.scenario();
    await this.storage.set({ demoSignedIn: true });
  }
  async signOut() {
    await this.storage.remove("demoSignedIn");
  }
  async account(): Promise<Status> {
    if (!(await this.storage.get("demoSignedIn")).demoSignedIn)
      return "signed-out";
    const mode = await this.scenario();
    switch (mode) {
      case "pending":
      case "rejected":
      case "suspended":
      case "signed-out":
        return mode;
      default:
        return "approved";
    }
  }
  async acquire(): Promise<Lease> {
    if ((await this.scenario()) === "another")
      return { acquired: false, reason: "already_in_use" };
    const until = Date.now() + leaseMs;
    await this.storage.set({ demoExpiry: until });
    return { acquired: true, expires_at: new Date(until).toISOString() };
  }
  async heartbeat() {
    const mode = await this.scenario();
    const expiry = Number((await this.storage.get("demoExpiry")).demoExpiry);
    if (mode !== "approved" || !(expiry > Date.now())) return false;
    await this.storage.set({ demoExpiry: Date.now() + leaseMs });
    return true;
  }
  async release() {
    await this.storage.remove("demoExpiry");
    return true;
  }
}
