import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FileText,
  MessageSquare,
  SendHorizontal,
} from "lucide-react";
import type { FixPlan, TaskDetail } from "../../lib/types.ts";
import { planGate } from "../../lib/plan-gate.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { timeAgo } from "../../lib/format.ts";
import { Button } from "../../components/ui/button.tsx";
import { Textarea } from "../../components/ui/field.tsx";
import { Markdown } from "../../components/ui/markdown.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

const CONFIDENCE: Record<
  string,
  { label: string; tone: "success" | "warning" | "neutral" }
> = {
  high: { label: "高置信度", tone: "success" },
  medium: { label: "中置信度", tone: "warning" },
  low: { label: "低置信度", tone: "neutral" },
};

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h4 className="mb-2 text-caption font-medium text-ink-3">{children}</h4>
  );
}

export function PlanGateNotice({ plan }: { plan: FixPlan }) {
  const gate = planGate(plan);
  if (!gate.reason) return null;
  const danger = gate.disabled;
  return (
    <section
      className={
        danger
          ? "flex items-start gap-2.5 rounded-control border border-danger/25 bg-danger-soft px-4 py-3"
          : "flex items-start gap-2.5 rounded-control border border-warning/25 bg-warning-soft px-4 py-3"
      }
    >
      <AlertTriangle
        className={
          danger
            ? "mt-0.5 size-4 shrink-0 text-danger"
            : "mt-0.5 size-4 shrink-0 text-warning"
        }
      />
      <div className="min-w-0">
        <p
          className={
            danger
              ? "text-label font-medium text-danger"
              : "text-label font-medium text-warning"
          }
        >
          {danger ? "无法继续执行" : "需要人工确认"}
        </p>
        <p
          className={
            danger
              ? "mt-0.5 text-caption leading-5 text-danger/90"
              : "mt-0.5 text-caption leading-5 text-warning/90"
          }
        >
          {gate.reason}
        </p>
        <p
          className={
            danger
              ? "mt-1 text-caption leading-5 text-danger/80"
              : "mt-1 text-caption leading-5 text-warning/80"
          }
        >
          {gate.guidance}
        </p>
      </div>
    </section>
  );
}

export function PlanDetails({
  plan,
  onApprove,
  approving,
  approveDisabled,
}: {
  plan: FixPlan;
  onApprove?: () => void;
  approving?: boolean;
  approveDisabled?: boolean;
}) {
  const confidence = CONFIDENCE[plan.rootCause.confidence] ?? CONFIDENCE.low!;
  const gate = planGate(plan);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const badge = gate.disabled
    ? { label: "无法执行", tone: "danger" as const }
    : gate.advisory
      ? { label: "需要人工确认", tone: "warning" as const }
      : { label: confidence.label, tone: confidence.tone };

  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface">
      <header className="border-b border-line-soft">
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((value) => !value)}
          className="flex w-full cursor-pointer flex-wrap items-center gap-2 px-4 py-2.5 text-left hover:bg-surface-hover"
        >
          <FileText className="size-4 shrink-0 text-ink-3" />
          <span className="text-label font-semibold text-ink">修复方案</span>
          <span
            className={
              badge.tone === "danger"
                ? "rounded-full border border-danger/25 bg-danger-soft px-1.5 text-micro text-danger"
                : badge.tone === "success"
                  ? "rounded-full border border-success/25 bg-success-soft px-1.5 text-micro text-success"
                  : badge.tone === "warning"
                    ? "rounded-full border border-warning/25 bg-warning-soft px-1.5 text-micro text-warning"
                    : "rounded-full border border-line bg-surface-selected px-1.5 text-micro text-ink-3"
            }
          >
            {badge.label}
          </span>
          <span className="ml-auto font-mono text-caption text-ink-3 tabular">
            {plan.files.length} 个拟改文件 · {plan.steps.length} 步
          </span>
          {detailsOpen ? (
            <ChevronUp className="size-3.5 shrink-0 text-ink-3" />
          ) : (
            <ChevronDown className="size-3.5 shrink-0 text-ink-3" />
          )}
        </button>
      </header>

      <div className="flex max-w-[840px] flex-col gap-3 px-5 py-4">
        <Markdown className="text-body leading-6 text-ink">
          {plan.summary}
        </Markdown>
        <p className="line-clamp-2 text-caption leading-5 text-ink-3">
          根因：{plan.rootCause.statement}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setDetailsOpen((value) => !value)}
          >
            {detailsOpen ? "收起完整方案" : "查看完整方案"}
          </Button>
          {onApprove ? (
            <Button
              variant="primary"
              size="sm"
              disabled={approving || approveDisabled || gate.disabled}
              onClick={onApprove}
            >
              {approving ? <Spinner className="size-3.5" /> : null}
              批准并执行
            </Button>
          ) : null}
        </div>
      </div>

      {detailsOpen ? (
        <div className="flex max-w-[840px] flex-col gap-5 border-t border-line-soft px-5 py-5">
          {plan.blocked ? (
            <section className="rounded-control border border-danger/25 bg-danger-soft px-4 py-3">
              <p className="text-label font-medium text-danger">
                缺少继续规划的信息
              </p>
              <p className="mt-1 text-caption leading-5 text-danger/90">
                {plan.blocked.reason}
              </p>
              {Array.isArray(plan.blocked.needed) &&
              plan.blocked.needed.length > 0 ? (
                <p className="mt-1 font-mono text-micro text-danger/80">
                  需要：{plan.blocked.needed.join("、")}
                </p>
              ) : null}
            </section>
          ) : null}

          <section className="border-t border-line-soft pt-5">
            <SectionLabel>根因</SectionLabel>
            <Markdown>{plan.rootCause.statement}</Markdown>
            {plan.rootCause.evidence.length > 0 ? (
              <ul className="mt-3 flex flex-col gap-2 border-l-2 border-line pl-3">
                {plan.rootCause.evidence.map((item, index) => (
                  <li key={`${item.file}:${item.line}:${index}`}>
                    <span className="font-mono text-caption text-accent">
                      {item.file}:{item.line}
                    </span>
                    <Markdown className="mt-0.5 text-caption leading-5 text-ink-2">
                      {item.why}
                    </Markdown>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          {plan.assumptions?.length ? (
            <section className="border-t border-line-soft pt-5">
              <SectionLabel>假设</SectionLabel>
              <ul className="flex flex-col gap-2">
                {plan.assumptions.map((item, index) => (
                  <li key={`${item.statement}:${index}`}>
                    <p className="text-caption leading-5 text-ink-2">
                      {item.statement}
                    </p>
                    <p
                      className={
                        item.impact === "high"
                          ? "mt-0.5 text-caption text-warning"
                          : "mt-0.5 text-caption text-ink-3"
                      }
                    >
                      {item.impact === "high" ? "高影响" : "低影响"} ·
                      如果不成立：{item.ifWrong}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="border-t border-line-soft pt-5">
            <SectionLabel>拟改文件</SectionLabel>
            <ul className="flex flex-col gap-2">
              {plan.files.map((file) => (
                <li
                  key={file.path}
                  className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
                >
                  <span className="break-all font-mono text-caption text-ink">
                    {file.path}
                  </span>
                  <span className="min-w-0 text-caption leading-5 text-ink-3">
                    — {file.reason}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="border-t border-line-soft pt-5">
            <SectionLabel>步骤</SectionLabel>
            <ol className="flex flex-col gap-2">
              {plan.steps.map((step) => (
                <li key={step.order} className="flex gap-3">
                  <span className="w-4 shrink-0 text-right font-mono text-caption text-ink-3 tabular">
                    {step.order}
                  </span>
                  <span className="text-caption leading-5 text-ink-2">
                    {step.description}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          {plan.alternatives?.length ? (
            <section className="border-t border-line-soft pt-5">
              <SectionLabel>备选方案</SectionLabel>
              <ul className="flex flex-col gap-2">
                {plan.alternatives.map((item, index) => (
                  <li key={`${item.approach}:${index}`}>
                    <span className="text-caption text-ink-2">
                      {item.approach}
                    </span>
                    <span className="ml-2 text-caption text-ink-3">
                      — {item.whyNot}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="border-t border-line-soft pt-5">
            <SectionLabel>测试计划</SectionLabel>
            <ul className="flex flex-col gap-1.5 text-caption text-ink-2">
              {plan.testPlan.length === 0 ? (
                <li className="text-ink-3">未列出</li>
              ) : (
                plan.testPlan.map((item) => (
                  <li key={item} className="flex gap-2 leading-5">
                    <span className="text-ink-faint">·</span>
                    {item}
                  </li>
                ))
              )}
            </ul>
          </section>

          <section className="border-t border-line-soft pt-5">
            <SectionLabel>风险</SectionLabel>
            <ul className="flex flex-col gap-1.5 text-caption text-ink-2">
              {plan.risks.length === 0 ? (
                <li className="text-ink-3">未列出</li>
              ) : (
                plan.risks.map((item) => (
                  <li key={item} className="flex gap-2 leading-5">
                    <span className="text-ink-faint">·</span>
                    {item}
                  </li>
                ))
              )}
            </ul>
          </section>
        </div>
      ) : null}
    </section>
  );
}

/**
 * 方案讨论区：展示历次审批评论，并允许在当前待审批轮次继续评论。
 * 发送评论即驳回当前方案，Agent 会带着全部历史反馈重新规划。
 */
export function PlanDiscussion({
  task,
  draft,
  onDraftChange,
  embedded = false,
}: {
  task: TaskDetail;
  draft: string;
  onDraftChange: (value: string) => void;
  embedded?: boolean;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const closed = !embedded && collapsed;
  const pending = task.status === "PLAN_REVIEW";
  const history = (task.planHistory ?? []).filter((entry) => entry.comment);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["task", task.id] });
    void queryClient.invalidateQueries({ queryKey: ["issues"] });
    void queryClient.invalidateQueries({ queryKey: ["issue", task.issueId] });
    void queryClient.invalidateQueries({ queryKey: ["stats"] });
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["agent"] });
  }

  async function sendComment() {
    if (!task.approvalId || !draft.trim() || busy) return;
    setBusy(true);
    try {
      await call("tasks.rejectPlan", {
        taskId: task.id,
        approvalId: task.approvalId,
        reason: draft.trim(),
      });
      toast.success("评论已发送，Agent 会据此重新规划");
      onDraftChange("");
      refresh();
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={
        embedded
          ? ""
          : "overflow-hidden rounded-card border border-line bg-surface"
      }
    >
      <header
        className={
          embedded ? "hidden" : "border-b border-line-soft"
        }
      >
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
          className="flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left hover:bg-surface-hover"
        >
          <MessageSquare className="size-4 shrink-0 text-ink-3" />
          <span className="text-label font-semibold text-ink">方案讨论</span>
          {history.length > 0 ? (
            <span className="rounded-full bg-surface-selected px-1.5 text-micro text-ink-3 tabular">
              {history.length}
            </span>
          ) : null}
          <span className="ml-auto min-w-0 truncate text-caption text-ink-3">
            {pending ? "评论会驳回并重新规划" : "历史审批反馈"}
          </span>
          {collapsed ? (
            <ChevronDown className="size-3.5 shrink-0 text-ink-3" />
          ) : (
            <ChevronUp className="size-3.5 shrink-0 text-ink-3" />
          )}
        </button>
      </header>

      {closed ? null : (
      <>
      <div className="px-4 py-3">
        {history.length === 0 ? (
          <p className="text-caption leading-5 text-ink-3">
            {pending
              ? "还没有反馈。对方案有疑问或想调整时，直接评论，Agent 会据此重新规划。"
              : "没有留下反馈。"}
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {history.map((entry) => {
              const version =
                (task.planHistory ?? []).findIndex(
                  (item) => item.id === entry.id,
                ) + 1;
              return (
                <li key={entry.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2 text-caption text-ink-3">
                    <span className="font-medium text-ink-2">
                      第 {version} 版方案
                    </span>
                    {entry.status === "approved" ? (
                      <span className="text-success">已批准</span>
                    ) : null}
                    <span className="font-mono tabular">
                      {timeAgo(entry.requestedAt)}
                    </span>
                  </div>
                  <p className="border-l-2 border-accent/40 pl-2.5 text-caption leading-5 whitespace-pre-wrap text-ink-2">
                    {entry.comment}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {pending ? (
        <div className="border-t border-line-soft px-4 py-3">
          <Textarea
            value={draft}
            onChange={(event) => onDraftChange(event.target.value)}
            placeholder="说明哪里需要调整，Agent 会带着这些反馈重新规划…"
            className="min-h-16"
          />
          <div className="mt-2 flex items-center justify-end">
            <Button
              variant="ghost"
              disabled={!draft.trim() || busy}
              onClick={() => void sendComment()}
            >
              {busy ? <Spinner /> : <SendHorizontal className="size-3.5" />}
              发送评论并重新规划
            </Button>
          </div>
        </div>
      ) : null}
      </>
      )}
    </section>
  );
}

