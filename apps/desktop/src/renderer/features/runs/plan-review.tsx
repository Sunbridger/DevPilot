import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Check, FileCode2, ShieldAlert, X } from "lucide-react";
import type { FixPlan, TaskDetail } from "../../lib/types.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Textarea } from "../../components/ui/field.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

const CONFIDENCE: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  high: { label: "高置信度", tone: "success" },
  medium: { label: "中置信度", tone: "warning" },
  low: { label: "低置信度", tone: "neutral" },
};

export function PlanDetails({ plan }: { plan: FixPlan }) {
  const confidence = CONFIDENCE[plan.rootCause.confidence] ?? CONFIDENCE.low!;

  return (
    <section className="rounded-lg border border-line bg-surface">
      <header className="flex items-center gap-2 border-b border-line-soft px-4 py-2.5">
        <span className="text-label font-semibold text-ink">修复方案</span>
        <Badge tone={confidence.tone}>{confidence.label}</Badge>
        <span className="ml-auto text-micro text-ink-3">
          {plan.files.length} 个拟改文件 · {plan.steps.length} 步
        </span>
      </header>

      <div className="flex flex-col gap-4 px-4 py-4">
        <p className="text-label leading-6 text-ink">{plan.summary}</p>

        <div>
          <h4 className="mb-1.5 text-micro font-medium tracking-wide text-ink-3">根因</h4>
          <p className="text-label leading-6 text-ink-2">{plan.rootCause.statement}</p>
          {plan.rootCause.evidence.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {plan.rootCause.evidence.map((item) => (
                <li
                  key={`${item.file}:${item.line}`}
                  className="flex gap-2 rounded-md bg-app px-2 py-1.5 font-mono text-micro text-ink-2"
                >
                  <span className="shrink-0 text-accent">
                    {item.file}:{item.line}
                  </span>
                  <span className="min-w-0 flex-1 font-sans">{item.why}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div>
          <h4 className="mb-1.5 text-micro font-medium tracking-wide text-ink-3">拟改文件</h4>
          <ul className="space-y-1">
            {plan.files.map((file) => (
              <li key={file.path} className="flex items-start gap-2 text-caption">
                <FileCode2 className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
                <span className="font-mono text-ink">{file.path}</span>
                <span className="text-ink-3">— {file.reason}</span>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h4 className="mb-1.5 text-micro font-medium tracking-wide text-ink-3">步骤</h4>
          <ol className="space-y-1.5">
            {plan.steps.map((step) => (
              <li key={step.order} className="flex gap-2 text-caption text-ink-2">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-surface-selected text-micro text-ink-3 tabular">
                  {step.order}
                </span>
                {step.description}
              </li>
            ))}
          </ol>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <h4 className="mb-1.5 text-micro font-medium tracking-wide text-ink-3">测试计划</h4>
            <ul className="space-y-1 text-caption text-ink-2">
              {plan.testPlan.map((item) => (
                <li key={item}>· {item}</li>
              ))}
            </ul>
          </div>
          <div>
            <h4 className="mb-1.5 text-micro font-medium tracking-wide text-ink-3">风险</h4>
            <ul className="space-y-1 text-caption text-ink-2">
              {plan.risks.length === 0 ? (
                <li className="text-ink-3">未列出</li>
              ) : (
                plan.risks.map((item) => (
                  <li key={item} className="flex gap-1.5">
                    <ShieldAlert className="mt-0.5 size-3 shrink-0 text-warning" />
                    {item}
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

export function PlanDecision({
  task,
  useWorktree = false,
}: {
  task: TaskDetail;
  useWorktree?: boolean;
}) {
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["task", task.id] });
    void queryClient.invalidateQueries({ queryKey: ["issues"] });
    void queryClient.invalidateQueries({ queryKey: ["issue", task.issueId] });
    void queryClient.invalidateQueries({ queryKey: ["stats"] });
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["agent"] });
  }

  async function approve() {
    if (!task.approvalId || busy) return;
    setBusy(true);
    try {
      await call("tasks.approvePlan", {
        taskId: task.id,
        approvalId: task.approvalId,
      });
      toast.success("已批准，开始修复");
      refresh();
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!task.approvalId || !reason.trim() || busy) return;
    setBusy(true);
    try {
      await call("tasks.rejectPlan", {
        taskId: task.id,
        approvalId: task.approvalId,
        reason: reason.trim(),
      });
      toast.success("已驳回，Agent 会重新规划");
      setRejecting(false);
      setReason("");
      refresh();
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setBusy(false);
    }
  }

  const pending = task.status === "PLAN_REVIEW";
  const approved =
    task.status === "EXECUTING" ||
    task.status === "VERIFYING" ||
    task.status === "COMPLETED";
  const rejected = task.status === "PLANNING" && Boolean(task.plan);

  return (
    <section className="rounded-lg border border-line bg-surface">
      <div className="px-4 py-4 text-caption leading-5 text-ink-2">
        {!task.plan
          ? "方案尚未生成，生成后需要你批准才会开始修改代码。"
          : pending
            ? useWorktree
              ? "方案已生成。批准后会在独立 worktree 中修改代码并运行测试；驳回需要说明原因。"
              : "方案已生成。批准后会在项目工作区修改代码并运行测试；驳回需要说明原因。"
            : approved
              ? "方案已批准，修复已开始或已完成。"
              : rejected
                ? "方案被驳回，Agent 正在根据你的理由重新规划。"
                : "任务已结束，审批未完成。"}
        {task.plan && !pending ? (
          <p className="mt-2 text-ink-3">{task.plan.summary}</p>
        ) : null}
      </div>

      {pending ? (
        <footer className="border-t border-line-soft px-4 py-3">
          {rejecting ? (
            <div className="flex flex-col gap-2">
              <Textarea
                autoFocus
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="说明哪里不对，Agent 会据此重新规划…"
                className="min-h-[72px]"
              />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setRejecting(false)}>
                  返回
                </Button>
                <Button
                  variant="danger"
                  disabled={!reason.trim() || busy}
                  onClick={() => void reject()}
                >
                  {busy ? <Spinner className="text-white" /> : <X className="size-3.5" />}
                  确认驳回
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setRejecting(true)}
              >
                驳回并重规划
              </Button>
              <Button
                variant="primary"
                disabled={!task.approvalId || busy}
                onClick={() => void approve()}
              >
                {busy ? <Spinner className="text-primary-foreground" /> : <Check className="size-3.5" />}
                批准并执行
              </Button>
            </div>
          )}
        </footer>
      ) : null}
    </section>
  );
}
