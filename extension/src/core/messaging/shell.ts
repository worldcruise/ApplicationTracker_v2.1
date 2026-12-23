/**
 * Account access state exposed by SessionManager.
 *
 * "approved" is intentionally excluded because an approved
 * account becomes "active" only after acquiring a valid lease.
 */
export type Access =
  | "active"
  | "signed-out"
  | "pending"
  | "suspended"
  | "rejected"
  | "another"
  | "expired"
  | "offline"
  | "unimplemented"
  | "error";

/**
 * Operations requested by the extension UI.
 *
 * Heartbeat, startup and recover are internal lifecycle
 * operations handled separately by SessionManager.
 */
export type Operation =
  | "account.get"
  | "account.signIn"
  | "account.signOut"
  | "lease.acquire"
  | "lease.release";

/**
 * Minimal asynchronous storage contract.
 *
 * Compatible with the Chrome Storage API and suitable
 * for development fixtures and test adapters.
 */
export interface StorageArea {
  get(
    keys: string | string[],
  ): Promise<Record<string, unknown>>;

  set(
    items: Record<string, unknown>,
  ): Promise<void>;

  remove(
    keys: string | string[],
  ): Promise<void>;
}
