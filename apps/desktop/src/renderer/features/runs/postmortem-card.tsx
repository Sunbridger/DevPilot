import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { toast } from "sonner";
import { navActions } from "../../app/navigation.ts";
import { usePostmortemForTask } from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { cn } from "../../lib/utils.ts";
import type { KnowledgeStatus } from "../../lib/types.ts";
import { Button } from "../../components/ui/button.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

const STATUS_LABEL: Record<KnowledgeStatus, string> = {
  draft: "草稿",
  approved: "已启用",
  archived: "已停用",
};

const STATUS_CLASS: Record<KnowledgeStatus, string> = {
  draft: "border-warning/25 bg-warning-soft text-warning",
  approved: "border-success/25 bg-success-soft text-success",
  archived: "border-line bg-canvas text-ink-3",
};

export function PostmortemCard({ taskId }: { taskId: string }) {
  const { data, isLoading } = usePostmortemForTask(taskId);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  if (isLoading || !data) return null;

  const { doc, job } = data;
  const running = job?.state === "pending" || job?.state === "running";

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: ["postmortem-task", taskId],
    });
    await queryClient.invalidateQueries({ queryKey: ["postmortems"] });
    await queryClient.invalidateQueries({ queryKey: ["postmortem"] });
  }

  async function generate() {
    if (busy) return;
    setBusy(true);
    try {
      await call("knowledge.generate", { taskId });
      await refresh();
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setBusy(false);
    }
  }

  async function enable() {
    if (!doc || busy) return;
    setBusy(true);
    try {
      await call("knowledge.setStatus", { id: doc.id, status: "approved" });
      await refresh();
      toast.success("复盘已启用");
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-start gap-3 px-4 py-4">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-selected">
        <BookOpen className="size-4 text-ink-3" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-micro text-ink-3">修复复盘</span>
          {doc ? (
            <span
              className={cn(
                "rounded-full border px-1.5 text-micro",
                STATUS_CLASS[doc.status],
              )}
            >
              {STATUS_LABEL[doc.status]}
            </span>
          ) : null}
        </div>
        {doc ? (
          <>
            <p className="mt-1 truncate text-label font-medium text-ink">
              {doc.title}
            </p>
            {doc.summary ? (
              <p className="mt-0.5 line-clamp-2 text-caption leading-5 text-ink-3">
                {doc.summary}
              </p>
            ) : null}
          </>
        ) : job?.state === "failed" ? (
          <p className="mt-1 text-caption text-danger">
            {job.error ?? "复盘生成失败"}
          </p>
        ) : running ? (
          <p className="mt-1 text-caption text-ink-3">
            正在整理这次修复的复盘
          </p>
        ) : (
          <p className="mt-1 text-caption text-ink-3">
            整理这次的错误方案、改动与最终方案
          </p>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 pt-0.5">
        {doc ? (
          <>
            {doc.status === "draft" ? (
              <Button
                variant="secondary"
                size="xs"
                disabled={busy}
                onClick={() => void enable()}
              >
                {busy ? <Spinner /> : null}
                确认启用
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                navActions.navigate({ kind: "postmortem", id: doc.id })
              }
            >
              查看复盘
            </Button>
          </>
        ) : running ? (
          <Button variant="secondary" size="xs" disabled>
            <Spinner />
            生成中
          </Button>
        ) : (
          <Button
            variant="secondary"
            size="xs"
            disabled={busy}
            onClick={() => void generate()}
          >
            {busy ? <Spinner /> : null}
            {job?.state === "failed" ? "重新生成" : "生成复盘"}
          </Button>
        )}
      </div>
    </div>
  );
}
