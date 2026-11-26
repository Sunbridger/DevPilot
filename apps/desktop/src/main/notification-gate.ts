export interface NotificationGate {
  shouldNotify(key: string, now: number): boolean;
}

/** 同一 key 在窗口内只通知一次；窗口外重新放行 */
export function createNotificationGate(windowMs = 60_000): NotificationGate {
  const last = new Map<string, number>();
  return {
    shouldNotify(key, now) {
      const previous = last.get(key);
      if (previous !== undefined && now - previous < windowMs) return false;
      last.set(key, now);
      return true;
    },
  };
}
