import { handlePing } from "./workflow-coordinator";

interface WorkerRuntime {
  runtime: {
    onMessage: {
      addListener(
        listener: (message: unknown, sender: { id?: string }, reply: (value: unknown) => void) => void,
      ): void;
    };
    id: string;
  };
}

export function registerMessageRouter({ runtime }: WorkerRuntime): void {
  runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id === runtime.id && message === "app:ping") {
      reply(handlePing());
    }
  });
}
