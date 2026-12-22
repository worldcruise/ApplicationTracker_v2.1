// A worker may have late HTTP replies from a revoked lease. Bind failures to
// the same object identity LocalStore already uses to fence successful reads.
export type AccessFailure = "UNAUTHORIZED" | "FORBIDDEN";
type Handler = (reason: AccessFailure) => Promise<void>;
const handlers = new WeakMap<object, Handler>();

export function bindAccess(scope: object, handler: Handler) {
  handlers.set(scope, handler);
}

export async function reportAccessFailure(
  scope: object,
  reason: AccessFailure,
) {
  await handlers.get(scope)?.(reason);
}
