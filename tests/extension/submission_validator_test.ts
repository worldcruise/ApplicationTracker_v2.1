import {
  identical,
  type Confirmation,
} from "../../extension/src/modules/submission-tracker/submission-validator.ts";

import type { Application } from "../../shared/contracts/application/index.ts";

const confirmation: Confirmation = {
  sourceQueueId: "queue-001",
  company: "Google",
  role: "Senior Software Engineer",
  salary: "USD 140,000-190,000 per year",
  description: "Software engineering position.",
  sourceUrl: "https://jobs.example.com/123",
  applicationUrl: "https://boards.greenhouse.io/google/jobs/123",
  submissionConfirmation: {
    provider: "greenhouse",
    method: "success_message",
  },
};

function savedApplication(): Application {
  return {
    ...confirmation,
    id: "application-001",
    status: "applied",
    createdAt: "2026-12-23T10:00:00Z",
  };
}

Deno.test("identical accepts the same submission snapshot", () => {
  if (!identical(confirmation, savedApplication())) {
    throw new Error("Identical submission was rejected.");
  }
});

Deno.test("identical ignores backend-generated metadata", () => {
  const saved: Application = {
    ...savedApplication(),
    id: "application-999",
    createdAt: "2026-12-24T10:00:00Z",
  };

  if (!identical(confirmation, saved)) {
    throw new Error("Backend metadata affected comparison.");
  }
});

Deno.test("identical rejects conflicting job snapshots", () => {
  const saved = savedApplication();

  const conflicting: Confirmation[] = [
    { ...confirmation, sourceQueueId: "queue-002" },
    { ...confirmation, company: "Microsoft" },
    { ...confirmation, role: "Software Engineer" },
    { ...confirmation, salary: "USD 100,000" },
    { ...confirmation, description: "Different description." },
    { ...confirmation, sourceUrl: "https://jobs.example.com/456" },
    { ...confirmation, applicationUrl: "https://example.com/apply" },
  ];

  for (const input of conflicting) {
    if (identical(input, saved)) {
      throw new Error("Conflicting snapshot was accepted.");
    }
  }
});

Deno.test("identical rejects conflicting submission evidence", () => {
  const saved = savedApplication();

  const providerMismatch: Confirmation = {
    ...confirmation,
    submissionConfirmation: {
      provider: "lever",
      method: "success_message",
    },
  };

  const methodMismatch: Confirmation = {
    ...confirmation,
    submissionConfirmation: {
      provider: "greenhouse",
      method: "confirmation_page",
    },
  };

  if (identical(providerMismatch, saved)) {
    throw new Error("Provider mismatch was accepted.");
  }

  if (identical(methodMismatch, saved)) {
    throw new Error("Confirmation method mismatch was accepted.");
  }
});
