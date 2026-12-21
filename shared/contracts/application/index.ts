import type { Job } from "../job/index.ts";
import type { SubmissionConfirmation } from "../submission/index.ts";

export interface Application extends Job {
  id: string;
  sourceQueueId: string;
  status: "applied";
  createdAt: string;
  submissionConfirmation: SubmissionConfirmation;
}
