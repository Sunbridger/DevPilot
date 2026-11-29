export type LastCompactionState =
  | "pending"
  | "running"
  | "done"
  | "failed"
  | null;

/**
 * done 之后按“新增”计数，避免未确认草稿的来源反复触发整理；
 * 首次或失败后仍按总量 20 兜底。
 */
export function shouldConsolidate(input: {
  count: number;
  fresh: number;
  lastState: LastCompactionState;
}): boolean {
  if (input.lastState === "pending" || input.lastState === "running") {
    return false;
  }
  if (input.lastState === "done") return input.fresh >= 8;
  return input.count >= 20;
}
