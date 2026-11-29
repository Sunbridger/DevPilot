export interface MemoryRefresher {
  /** 同一项目的连续编辑合并成一次物化。 */
  schedule(projectId: string): void;
}

/**
 * 复盘被编辑/启停/删除后写穿到内存投影，让下一次规划直接命中最新文件；
 * 防抖避免一次编辑引发多次磁盘写入。
 */
export function createMemoryRefresher(deps: {
  materialize(projectId: string): Promise<unknown>;
  onError?(error: unknown): void;
  delayMs?: number;
}): MemoryRefresher {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const delay = deps.delayMs ?? 300;

  return {
    schedule(projectId: string): void {
      const existing = timers.get(projectId);
      if (existing) clearTimeout(existing);
      timers.set(
        projectId,
        setTimeout(() => {
          timers.delete(projectId);
          void deps.materialize(projectId).catch((error) => {
            deps.onError?.(error);
          });
        }, delay),
      );
    },
  };
}
