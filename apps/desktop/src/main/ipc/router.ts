import { IpcRequestSchema } from "@devpilot/shared";
import type { IpcRequest, IpcResult } from "@devpilot/shared";

export type CallFn = (request: IpcRequest) => Promise<unknown>;

/**
 * 纯函数路由：先校验再转发。
 * 与 electron 解耦，便于在 node 测试里验证契约。
 */
export async function handleRequest(
  call: CallFn,
  raw: unknown,
): Promise<IpcResult> {
  const parsed = IpcRequestSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "INVALID_REQUEST" };

  try {
    return { ok: true, value: await call(parsed.data) };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}
