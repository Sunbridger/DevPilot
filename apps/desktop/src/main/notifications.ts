import { Notification } from "electron";
import { createNotificationGate } from "./notification-gate.ts";

const gate = createNotificationGate();

export function notify(
  kind: "plan_review" | "completed" | "failed" | "autofix_blocked",
  title: string,
  body: string,
  onClick?: () => void,
): void {
  if (!Notification.isSupported()) return;
  if (!gate.shouldNotify(`${kind}:${title}`, Date.now())) return;
  const notification = new Notification({ title, body });
  if (onClick) notification.on("click", onClick);
  notification.show();
}
