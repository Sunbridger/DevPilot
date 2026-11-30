import { useState } from "react";
import { ChevronRight, Copy, FileCode2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "../../lib/utils.ts";
import { EmptyState } from "../../components/ui/empty.tsx";
import { Button } from "../../components/ui/button.tsx";
import { parseDiff } from "./diff-model.ts";

export function DiffView({ diff }: { diff: string | null }) {
  const files = diff ? parseDiff(diff) : [];
  const totalAdd = files.reduce((sum, file) => sum + file.additions, 0);
  const totalDel = files.reduce((sum, file) => sum + file.deletions, 0);
  const [copied, setCopied] = useState(false);

  if (!diff) {
    return (
      <EmptyState
        icon={<FileCode2 className="size-4" />}
        title="还没有可展示的改动"
        description="任务完成或进入自测后，这里会显示本次任务的代码改动。"
      />
    );
  }

  async function copy() {
    await navigator.clipboard.writeText(diff!);
    setCopied(true);
    toast.success("已复制 patch");
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 px-1 font-mono text-caption text-ink-3 tabular">
        <span>{files.length} 个文件</span>
        <span className="text-success-ink">+{totalAdd}</span>
        <span className="text-danger-ink">−{totalDel}</span>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={() => void copy()}>
          <Copy className="size-3.5" />
          {copied ? "已复制" : "复制 patch"}
        </Button>
      </div>

      {files.map((file) => (
        <details
          key={file.path}
          open={file.lines.length < 700}
          className="group overflow-hidden rounded-control border border-line bg-surface"
        >
          <summary className="sticky top-0 z-10 flex cursor-pointer list-none items-center gap-2 border-b border-line-soft bg-surface px-3 py-2 hover:bg-surface-hover/50">
            <ChevronRight className="size-3.5 text-ink-faint transition-transform group-open:rotate-90" />
            <span className="rounded border border-line px-1 text-micro font-medium text-ink-3">
              {file.status}
            </span>
            <span className="truncate font-mono text-caption text-ink">{file.path}</span>
            <span className="ml-auto shrink-0 font-mono text-micro tabular">
              <span className="text-success-ink">+{file.additions}</span>{" "}
              <span className="text-danger-ink">−{file.deletions}</span>
            </span>
          </summary>
          <div className="max-h-[520px] overflow-auto font-mono text-micro leading-5">
            {file.lines.map((line, index) =>
              line.kind === "hunk" ? (
                <div
                  key={index}
                  className="border-y border-line-soft bg-surface-selected/60 px-3 py-1 text-ink-3"
                >
                  {line.text}
                </div>
              ) : (
                <div
                  key={index}
                  className={cn(
                    "flex whitespace-pre",
                    line.kind === "add" && "bg-success-soft/50 text-success-ink",
                    line.kind === "del" && "bg-danger-soft/50 text-danger-ink",
                    line.kind === "ctx" && "text-ink-2",
                  )}
                >
                  <span className="w-10 shrink-0 pr-2 text-right text-ink-faint tabular select-none">
                    {line.oldNo ?? ""}
                  </span>
                  <span className="w-10 shrink-0 border-r border-line-soft pr-2 text-right text-ink-faint tabular select-none">
                    {line.newNo ?? ""}
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 border-l-2 pl-3 pr-3",
                      line.kind === "add" && "border-success/50",
                      line.kind === "del" && "border-danger/50",
                      line.kind === "ctx" && "border-transparent",
                    )}
                  >
                    {line.text || " "}
                  </span>
                </div>
              ),
            )}
          </div>
        </details>
      ))}
    </div>
  );
}
