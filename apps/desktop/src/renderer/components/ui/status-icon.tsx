import type { IssueStage } from "@devpilot/shared";
import { cn } from "../../lib/utils.ts";

const TONE: Record<IssueStage | "cancelled", string> = {
  todo: "text-ink-faint",
  plan_review: "text-warning",
  executing: "text-accent",
  verifying: "text-accent",
  completed: "text-success",
  failed: "text-danger",
  cancelled: "text-ink-faint",
};

export function StatusIcon({
  stage,
  cancelled,
  className,
  size = 14,
  animated,
}: {
  stage: IssueStage;
  cancelled?: boolean;
  className?: string;
  size?: number;
  /** 默认让执行中/自测中的图标旋转；传 false 可关闭 */
  animated?: boolean;
}) {
  const key = cancelled ? "cancelled" : stage;
  const spinning =
    animated ?? (key === "executing" || key === "verifying");
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      className={cn("shrink-0", TONE[key], spinning && "status-spin", className)}
      aria-hidden
    >
      {key === "todo" && (
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2.2 2"
        />
      )}
      {key === "plan_review" && (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="8" cy="8" r="2.2" fill="currentColor" />
        </>
      )}
      {key === "executing" && (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.35" />
          <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}
      {key === "verifying" && (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.35" />
          <path d="M8 2a6 6 0 0 1 5.2 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="8" cy="8" r="1.6" fill="currentColor" />
        </>
      )}
      {key === "completed" && (
        <>
          <circle cx="8" cy="8" r="6.2" fill="currentColor" />
          <path d="M5.2 8.1 7.1 10l3.8-4" fill="none" stroke="var(--surface)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {key === "failed" && (
        <>
          <circle cx="8" cy="8" r="6.2" fill="currentColor" />
          <path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="var(--surface)" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )}
      {key === "cancelled" && (
        <>
          <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M4.2 11.8 11.8 4.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}
