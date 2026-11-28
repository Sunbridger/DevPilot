import { useState } from "react";
import { ChevronRight, Copy, FileCode2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "../../lib/utils.ts";
import { EmptyState } from "../../components/ui/empty.tsx";
import { Button } from "../../components/ui/button.tsx";

interface DiffFile {
  path: string;
  status: "A" | "M" | "D";
  additions: number;
  deletions: number;
  lines: string[];
}

function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      current = {
        path: match?.[2] ?? match?.[1] ?? line,
        status: "M",
        additions: 0,
        deletions: 0,
        lines: [line],
      };
      files.push(current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("new file mode")) current.status = "A";
    if (line.startsWith("deleted file mode")) current.status = "D";
    if (line.startsWith("+") && !line.startsWith("+++")) current.additions += 1;
    if (line.startsWith("-") && !line.startsWith("---")) current.deletions += 1;
    if (!line.startsWith("index ") && !line.startsWith("---") && !line.startsWith("+++")) {
      current.lines.push(line);
    }
  }
  return files;
}

export function DiffView({ diff }: { diff: string | null }) {
  const files = diff ? parseDiff(diff) : [];
  const totalAdd = files.reduce((sum, file) => sum + file.additions, 0);
  const totalDel = files.reduce((sum, file) => sum + file.deletions, 0);
  const [copied, setCopied] = useState(false);

  if (!diff) {
    return (
      <EmptyState
        icon={<FileCode2 className="size-5" />}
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
        <span className="text-success">+{totalAdd}</span>
        <span className="text-danger">−{totalDel}</span>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={() => void copy()}>
          <Copy className="size-3" />
          {copied ? "已复制" : "复制 patch"}
        </Button>
      </div>

      {files.map((file) => (
        <details
          key={file.path}
          open={file.lines.length < 700}
          className="group overflow-hidden rounded-control border border-line bg-surface"
        >
          <summary className="flex cursor-pointer list-none items-center gap-2 border-b border-line-soft px-3 py-2 hover:bg-surface-hover/50">
            <ChevronRight className="size-3.5 text-ink-faint transition-transform group-open:rotate-90" />
            <span className="rounded border border-line px-1 text-micro font-medium text-ink-3">
              {file.status}
            </span>
            <span className="truncate font-mono text-caption text-ink">{file.path}</span>
            <span className="ml-auto shrink-0 font-mono text-micro tabular">
              <span className="text-success">+{file.additions}</span>{" "}
              <span className="text-danger">−{file.deletions}</span>
            </span>
          </summary>
          <div className="max-h-[520px] overflow-auto font-mono text-micro leading-5">
            {file.lines.map((line, index) => {
              const kind = line.startsWith("@@")
                ? "hunk"
                : line.startsWith("+")
                  ? "add"
                  : line.startsWith("-")
                    ? "del"
                    : "ctx";
              return (
                <div
                  key={index}
                  className={cn(
                    "flex whitespace-pre px-3",
                    kind === "add" && "bg-success-soft text-success",
                    kind === "del" && "bg-danger-soft text-danger",
                    kind === "hunk" && "bg-accent-soft text-accent",
                    kind === "ctx" && "text-ink-2",
                  )}
                >
                  <span className="w-10 shrink-0 select-none pr-2 text-right text-ink-faint">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1">{line || " "}</span>
                </div>
              );
            })}
          </div>
        </details>
      ))}
    </div>
  );
}
