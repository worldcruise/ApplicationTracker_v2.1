import type { Job } from "../job/index.ts";

export type QueueStatus = "Queued" | "Generating" | "Ready" | "Failed" | "Submission Pending";

export interface JobQueueItem extends Job {
  id: string;
  status: QueueStatus;
  createdAt: string;
  updatedAt: string;
}
