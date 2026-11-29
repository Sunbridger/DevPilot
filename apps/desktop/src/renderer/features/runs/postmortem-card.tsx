import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { toast } from "sonner";
import { navActions } from "../../app/navigation.ts";
import { usePostmortemForTask } from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { Button } from "../../components/ui/button.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

const STATUS_LABEL = {
  draft: "草稿",
  approved: "已启用",
  archived: "已停用",
} as const;

export function PostmortemCard({ taskId }: { taskId: string }) {
  const { data, isLoading } = usePostmortemForTask(taskId);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);

  if (isLoading || !data) return null;

  const { doc, job } = data;

  async function generate() {
    if (busy) return;
    setBusy(true);
    try {
      await call("knowledge.generate", { taskId });
      await queryClient.invalidateQueries({
        queryKey: ["postmortem-task", taskId],
      });
      await queryClient.invalidateQueries({ queryKey: ["postmortems"] });
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setBusy(false);
    }
  }

  const running = job?.state === "pending" || job?.state === "running";

  return (
    <section className="rounded-control border border-line-soft bg-canvas/40 px-4 py-3">
      <div className="flex items-center gap-2">
        <BookOpen className="size-3.5 shrink-0 text-ink-3" />
        <span className="text-caption font-medium text-ink">修复复盘</span>
        {doc ? (
          <span className="rounded-full border border-line px-1.5 py-0.5 text-micro text-ink-3">
            {STATUS_LABEL[doc.status]}
          </span>
        ) : null}
        <div className="ml-auto">
          {doc ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                navActions.navigate({ kind: "postmortem", id: doc.id })
              }
            >
              查看复盘
            </Button>
          ) : running ? (
            <Button variant="ghost" size="xs" disabled>
              <Spinner />
              生成中
            </Button>
          ) : (
            <Button
              variant="ghost"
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

      {doc ? (
        <p className="mt-1.5 text-caption text-ink-2">
          {doc.title}
          {doc.summary ? <span className="text-ink-3"> · {doc.summary}</span> : null}
        </p>
      ) : job?.state === "failed" ? (
        <p className="mt-1.5 text-caption text-danger">
          {job.error ?? "复盘生成失败"}
        </p>
      ) : running ? (
        <p className="mt-1.5 text-caption text-ink-3">
          正在整理这次的错误方案、改动与最终方案。
        </p>
      ) : (
        <p className="mt-1.5 text-caption text-ink-3">
          把这次修复沉淀为可复用的复盘；确认启用后，后续规划会参考它。
        </p>
      )}
    </section>
  );
}
