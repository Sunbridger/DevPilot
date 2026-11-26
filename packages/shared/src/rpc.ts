import { z } from "zod";

export const RpcMessageSchema = z.union([
  z.object({
    kind: z.literal("call"),
    id: z.number().int().positive(),
    ch: z.string().min(1),
    args: z.unknown(),
  }),
  z.object({
    kind: z.literal("reply"),
    id: z.number().int().positive(),
    ok: z.boolean(),
    value: z.unknown().optional(),
    error: z.string().optional(),
  }),
  z.object({
    kind: z.literal("event"),
    event: z.unknown(),
  }),
]);

export type RpcMessage = z.infer<typeof RpcMessageSchema>;

export function encodeRpc(message: RpcMessage): string {
  return JSON.stringify(message) + "\n";
}

export function parseRpcLine(line: string): RpcMessage | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = RpcMessageSchema.safeParse(JSON.parse(trimmed));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
