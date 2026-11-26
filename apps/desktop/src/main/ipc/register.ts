import { ipcMain } from "electron";
import { handleRequest } from "./router.ts";
import type { CallFn } from "./router.ts";

export function registerIpc(call: CallFn): void {
  ipcMain.handle("devpilot:call", async (_event, raw: unknown) =>
    handleRequest(call, raw),
  );
}
