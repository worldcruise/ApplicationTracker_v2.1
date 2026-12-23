import type { Confirmation } from "../../modules/submission-tracker/submission-validator";

/**
 * Contract for confirming a manually submitted application.
 *
 * The adapter returns the raw HTTP Response so the caller
 * can handle status codes and the standard API response envelope.
 *
 * The stable sourceQueueId inside Confirmation is used by
 * the backend for idempotency.
 */
export interface ConfirmationApi {
  postConfirmation(
    path: "/v1/applications/confirm",
    input: Confirmation,
  ): Promise<Response>;
}
