import { registerMessageRouter } from "./message-router";

type WorkerChrome = Parameters<typeof registerMessageRouter>[0] & {
  sidePanel: { setPanelBehavior(options: { openPanelOnActionClick: boolean }): Promise<void> };
};

declare const chrome: WorkerChrome;

registerMessageRouter(chrome);
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
