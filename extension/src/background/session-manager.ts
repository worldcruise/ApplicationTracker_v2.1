import type { Access, Operation, StorageArea } from "../core/messaging/shell";
import { Unimplemented, type SessionApi } from "../core/api-client/mock";
import {
  bindAccess,
  type AccessFailure,
} from "../core/api-client/session-access";

interface LeaseScope {
  readonly current: object;
  activate(owner: string, until: number): Promise<void>;
  lock(): void;
}

export const heartbeatAlarm = "account.heartbeat";
interface Alarms {
  get(name: string): Promise<{ periodInMinutes?: number } | undefined>;
  create(
    name: string,
    options: { periodInMinutes: number },
  ): void | Promise<void>;
  clear(name: string): Promise<boolean>;
}

export class SessionManager {
  private tail = Promise.resolve();
  private state?: Access;
  constructor(
    private api: SessionApi,
    private alarms: Alarms,
    private session: StorageArea,
    private notify: (lost: boolean) => void,
    private local?: LeaseScope,
  ) {}

  // Serialize denials with sign-in, renewal and account changes. An old
  // request must never revoke a replacement session.
  private denied(scope: object, reason: AccessFailure) {
    const task = this.tail.then(async () => {
      try {
        if (this.local?.current !== scope) return;
      } catch {
        return; // Already locked.
      }
      this.local.lock();
      const signedOut = reason === "UNAUTHORIZED";
      this.state = signedOut ? "signed-out" : "expired";
      this.notify(true);
      await Promise.allSettled([
        this.alarms.clear(heartbeatAlarm),
        this.session.remove("leaseUntil"),
        ...(signedOut ? [this.session.set({ authRequired: true })] : []),
      ]);
    });
    this.tail = task.catch(() => {});
    return task;
  }

  run(
    action: Operation | "heartbeat" | "startup" | "recover",
  ): Promise<Access> {
    const task = this.tail.then(async () => {
      if (
        action === "account.signIn" ||
        action === "account.signOut" ||
        action === "lease.release"
      )
        this.local?.lock();
      let state: Access;
      try {
        state = await this.step(action);
        if (state === "active") {
          if (this.local) {
            const expiry = Number(
              (await this.session.get("leaseUntil")).leaseUntil,
            );
            await this.local.activate(this.api.candidateId, expiry);
            const scope = this.local.current;
            bindAccess(scope, (reason) => this.denied(scope, reason));
          }
          if ((await this.alarms.get(heartbeatAlarm))?.periodInMinutes !== 2)
            await this.alarms.create(heartbeatAlarm, { periodInMinutes: 2 });
        }
      } catch (error) {
        state =
          error instanceof Unimplemented
            ? "unimplemented"
            : error instanceof TypeError
              ? "offline"
              : "error";
      }
      if (state !== "active") {
        this.local?.lock();
        await Promise.allSettled([
          this.alarms.clear(heartbeatAlarm),
          this.session.remove("leaseUntil"),
        ]);
      }
      const previous = this.state;
      this.state = state;
      // A failed sign-in belongs to its requester. A broadcast would replace
      // that actionable error with the still signed-out account projection.
      const failedLogin =
        action === "account.signIn" &&
        previous !== "active" &&
        ["offline", "unimplemented", "error"].includes(state);
      // Waking the worker with a successfully renewed lease keeps the same
      // session. Broadcasting an account change here would discard an open
      // correction form or its capture result. Failed recovery still locks views.
      const resumed =
        previous === undefined && action === "recover" && state === "active";
      if (
        !resumed &&
        !failedLogin &&
        previous !== state &&
        (previous !== undefined || action !== "account.get")
      )
        this.notify(state !== "active");
      return state;
    });
    this.tail = task.then(
      () => {},
      () => {},
    );
    return task;
  }

  private async step(
    action: Operation | "heartbeat" | "startup" | "recover",
  ): Promise<Access> {
    if (action === "account.signOut" || action === "lease.release") {
      try {
        await this.api.release();
      } finally {
        if (action === "account.signOut") await this.api.signOut();
      }
      return action === "account.signOut" ? "signed-out" : "expired";
    }
    if (action === "account.signIn") {
      await this.api.signIn();
      await this.session.remove("authRequired");
    } else if ((await this.session.get("authRequired")).authRequired) {
      return "signed-out";
    }
    const status = await this.api.account();
    if (status !== "approved") return status;
    const until = Number((await this.session.get("leaseUntil")).leaseUntil);
    if (
      action === "heartbeat" ||
      (action === "recover" && until > Date.now())
    ) {
      const now = Date.now();
      if (!(until > now) || !(await this.api.heartbeat())) return "expired";
      await this.session.set({ leaseUntil: now + 600_000 });
      return "active";
    }
    if (action === "account.get" || action === "recover") {
      if (until > Date.now()) return "active";
      return this.state === "another" ? "another" : "expired";
    }
    const result = await this.api.acquire();
    if (!result.acquired) return "another";
    const expiry = Date.parse(result.expires_at);
    if (!(expiry > Date.now())) return "expired";
    await this.session.set({ leaseUntil: expiry });
    return "active";
  }
}
