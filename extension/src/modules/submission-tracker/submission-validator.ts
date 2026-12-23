import type { Application } from "../../../../shared/contracts/application/index.ts";

/**
 * Submission confirmation request.
 * Backend-generated fields are excluded.
 */
export type Confirmation = Omit<
  Application,
  "id" | "createdAt" | "status"
>;

const snapshotFields = [
  "sourceQueueId",
  "company",
  "role",
  "salary",
  "description",
  "sourceUrl",
  "applicationUrl",
] as const satisfies readonly (keyof Confirmation)[];

/**
 * Determines whether an existing Application represents
 * exactly the same submission operation.
 *
 * Mirrors the backend application-workflow/matches().
 */
export function identical(
  input: Confirmation,
  saved: Application,
): boolean {
  return (
    snapshotFields.every(
      (field) => input[field] === saved[field],
    ) &&
    input.submissionConfirmation.provider ===
      saved.submissionConfirmation.provider &&
    input.submissionConfirmation.method ===
      saved.submissionConfirmation.method
  );
}
