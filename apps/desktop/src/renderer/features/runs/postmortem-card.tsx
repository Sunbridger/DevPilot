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
    <div className="flex items-center gap-3 px-4 py-3">
      <BookOpen className="size-4 shrink-0 text-ink-3" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-label font-medium text-ink">修复复盘</span>
          {doc ? (
            <span className="rounded-full border border-line px-1.5 py-0.5 text-micro text-ink-3">
              {STATUS_LABEL[doc.status]}
            </span>
          ) : null}
        </div>
        {doc ? (
          <p className="truncate text-caption text-ink-3">
            {doc.title}
            {doc.summary ? ` · ${doc.summary}` : ""}
          </p>
        ) : job?.state === "failed" ? (
          <p className="truncate text-caption text-danger">
            {job.error ?? "复盘生成失败"}
          </p>
        ) : running ? (
          <p className="text-caption text-ink-3">正在整理这次修复的复盘</p>
        ) : (
          <p className="text-caption text-ink-3">
            整理这次的错误方案、改动与最终方案
          </p>
        )}
      </div>

      {doc ? (
        <Button
          variant="secondary"
          size="xs"
          onClick={() =>
            navActions.navigate({ kind: "postmortem", id: doc.id })
          }
        >
          查看复盘
        </Button>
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
  );
}
