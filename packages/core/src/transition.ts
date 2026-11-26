import { TRANSITIONS, isTerminal } from "./status.ts";
import type { TaskStatus } from "./status.ts";

export type TransitionResult =
  | { ok: true; to: TaskStatus }
  | { ok: false; reason: "ILLEGAL_TRANSITION" | "TERMINAL" };

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return !isTerminal(from) && TRANSITIONS[from].includes(to);
}

export function transition(from: TaskStatus, to: TaskStatus): TransitionResult {
  if (isTerminal(from)) return { ok: false, reason: "TERMINAL" };
  if (!TRANSITIONS[from].includes(to)) {
    return { ok: false, reason: "ILLEGAL_TRANSITION" };
  }
  return { ok: true, to };
}
