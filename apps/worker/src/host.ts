import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { encodeRpc, parseRpcLine } from "@devpilot/shared";
import type { IpcRequest } from "@devpilot/shared";

export interface WorkerHostOptions {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  requestTimeoutMs?: number;
}

export interface WorkerHost {
  start(): Promise<void>;
  stop(): Promise<void>;
  call(request: IpcRequest): Promise<unknown>;
  isRunning(): boolean;
  onEvent(listener: (event: unknown) => void): () => void;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Worker 宿主：一行一个 JSON 的 stdio RPC。
 * Electron 侧用同样协议包 utilityProcess；测试用普通子进程。
 */
export function createWorkerHost(options: WorkerHostOptions): WorkerHost {
  const timeoutMs = options.requestTimeoutMs ?? 30_000;
  let child: ChildProcessWithoutNullStreams | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();
  const listeners = new Set<(event: unknown) => void>();

  function failAll(reason: string): void {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    pending.clear();
  }

  function handleLine(line: string): void {
    const message = parseRpcLine(line);
    if (!message) return;

    if (message.kind === "event") {
      for (const listener of listeners) listener(message.event);
      return;
    }
    if (message.kind !== "reply") return;

    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message.value);
    else entry.reject(new Error(message.error ?? "WORKER_ERROR"));
  }

  async function start(): Promise<void> {
    if (child) return;

    const proc = spawn(options.command, options.args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: options.env ?? process.env,
    });
    child = proc;

    createInterface({ input: proc.stdout }).on("line", handleLine);

    proc.on("exit", () => {
      if (child === proc) child = null;
      failAll("WORKER_EXITED");
    });

    await new Promise<void>((resolve, reject) => {
      proc.once("spawn", () => resolve());
      proc.once("error", (err) => {
        if (child === proc) child = null;
        reject(err);
      });
    });
  }

  function call(request: IpcRequest): Promise<unknown> {
    const proc = child;
    if (!proc || !proc.stdin.writable) {
      return Promise.reject(new Error("WORKER_NOT_RUNNING"));
    }

    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("WORKER_TIMEOUT"));
      }, timeoutMs);

      pending.set(id, { resolve, reject, timer });
      proc.stdin.write(
        encodeRpc({
          kind: "call",
          id,
          ch: request.ch,
          args: "args" in request ? request.args : {},
        }),
      );
    });
  }

  async function stop(): Promise<void> {
    const proc = child;
    if (!proc) return;
    child = null;
    failAll("WORKER_STOPPED");
    await new Promise<void>((resolve) => {
      if (proc.exitCode !== null) return resolve();
      proc.once("exit", () => resolve());
      proc.kill("SIGTERM");
    });
  }

  return {
    start,
    stop,
    call,
    isRunning: () => child !== null,
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
