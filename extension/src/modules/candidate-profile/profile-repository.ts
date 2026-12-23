import type {
  CandidateProfile,
  CandidateProfileRecord,
} from "../../../../shared/contracts/candidate-profile";

/**
 * Repository contract consumed by MockApiAdapter.
 *
 * Storage implementations are asynchronous to support
 * IndexedDB and future persistent repositories.
 */
export interface ProfileRepository {
  /**
   * Checks repository availability.
   */
  check(): void;

  /**
   * Retrieves the existing Candidate Profile record.
   */
  mockRecord(): Promise<CandidateProfileRecord>;

  /**
   * Creates or updates a Candidate Profile.
   *
   * expectedRevision:
   * - null: create a new record.
   * - number: update using the expected revision.
   */
  mockCommit(
    profile: CandidateProfile,
    expectedRevision: number | null,
  ): Promise<CandidateProfileRecord>;
}
