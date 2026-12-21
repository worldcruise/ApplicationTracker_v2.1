import { notImplemented } from "../shared/errors.ts";

export const applicationRoutes = [
  { method: "POST", path: /^\/v1\/applications\/confirm$/, handle: notImplemented },
  { method: "GET", path: /^\/v1\/applications$/, handle: notImplemented },
  { method: "GET", path: /^\/v1\/applications\/(?!confirm$)[^/]+$/, handle: notImplemented },
];
