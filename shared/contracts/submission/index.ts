export interface SubmissionConfirmation {
  provider: string;
  method: "provider_confirmation" | "confirmation_page" | "success_message";
}
