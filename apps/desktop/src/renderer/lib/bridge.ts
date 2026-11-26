interface CallResult {
  ok: boolean;
  value?: unknown;
  error?: string;
}

interface Bridge {
  call(request: unknown): Promise<CallResult>;
  onTaskEvent(listener: (event: unknown) => void): () => void;
  onOpenIssue(listener: (issueId: string) => void): () => void;
}

declare global {
  interface Window {
    devpilot?: Bridge;
  }
}

export class BridgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BridgeError";
  }
}

export async function call<T>(
  ch: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const bridge = window.devpilot;
  if (!bridge) throw new BridgeError("BRIDGE_MISSING");
  const result = await bridge.call(args === undefined ? { ch } : { ch, args });
  if (!result.ok) throw new BridgeError(result.error ?? "IPC_FAILED");
  return result.value as T;
}

export function onWorkerEvent(
  listener: (event: unknown) => void,
): () => void {
  return window.devpilot?.onTaskEvent(listener) ?? (() => {});
}

export function onOpenIssue(listener: (issueId: string) => void): () => void {
  return window.devpilot?.onOpenIssue(listener) ?? (() => {});
}
