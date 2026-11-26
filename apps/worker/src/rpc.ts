import { encodeRpc, parseRpcLine } from "@devpilot/shared";

export type RpcHandler = (args: unknown) => Promise<unknown> | unknown;
export type RpcHandlers = Record<string, RpcHandler>;

/**
 * 一行一个 JSON 的调用处理器。
 * 任何异常都必须回落成 error reply，绝不能让 Worker 进程退出。
 */
export function createRpcServer(
  handlers: RpcHandlers,
  write: (line: string) => void,
): (line: string) => Promise<void> {
  return async (line: string) => {
    const message = parseRpcLine(line);
    if (!message || message.kind !== "call") return;

    const handler = handlers[message.ch];
    if (!handler) {
      write(encodeRpc({ kind: "reply", id: message.id, ok: false, error: "UNKNOWN_CHANNEL" }));
      return;
    }

    try {
      const value = await handler(message.args);
      write(encodeRpc({ kind: "reply", id: message.id, ok: true, value }));
    } catch (err) {
      write(
        encodeRpc({
          kind: "reply",
          id: message.id,
          ok: false,
          error: String(err),
        }),
      );
    }
  };
}
