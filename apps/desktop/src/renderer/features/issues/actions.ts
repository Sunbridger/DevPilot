import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { navActions } from "../../app/navigation.ts";
import type { IssueSummary } from "../../lib/types.ts";

export function useIssueActions() {
  const queryClient = useQueryClient();

  function refresh(issueId?: string) {
    void queryClient.invalidateQueries({ queryKey: ["issues"] });
    void queryClient.invalidateQueries({ queryKey: ["stats"] });
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["agent"] });
    if (issueId) {
      void queryClient.invalidateQueries({ queryKey: ["issue", issueId] });
    }
  }

  async function start(issue: IssueSummary): Promise<void> {
    try {
      const result = await call<{ id: string; existing: boolean }>(
        "tasks.enqueue",
        { issueId: issue.id, projectId: issue.projectId ?? undefined },
      );
      refresh(issue.id);
      toast.success(result.existing ? "已有进行中的修复，已为你打开" : "已开始生成修复方案");
      navActions.navigate({ kind: "issue", id: issue.id });
    } catch (error) {
      toast.error(humanError(error));
    }
  }

  async function cancel(taskId: string, issueId?: string): Promise<void> {
    try {
      await call("tasks.cancel", { taskId });
      refresh(issueId);
      toast.success("已请求取消");
    } catch (error) {
      toast.error(humanError(error));
    }
  }

  return { start, cancel, refresh };
}
