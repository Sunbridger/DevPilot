import { contextBridge, ipcRenderer } from "electron";

const api = {
  call: (request: unknown): Promise<unknown> =>
    ipcRenderer.invoke("devpilot:call", request),

  onTaskEvent: (listener: (event: unknown) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown) => listener(payload);
    ipcRenderer.on("devpilot:event", handler);
    return () => {
      ipcRenderer.removeListener("devpilot:event", handler);
    };
  },

  onOpenIssue: (listener: (issueId: string) => void): (() => void) => {
    const handler = (_event: unknown, issueId: string) => listener(issueId);
    ipcRenderer.on("devpilot:open-issue", handler);
    return () => {
      ipcRenderer.removeListener("devpilot:open-issue", handler);
    };
  },
};

contextBridge.exposeInMainWorld("devpilot", api);

export type DevPilotApi = typeof api;
