import { Copy, FileText } from "lucide-react";
import { toast } from "sonner";
import type { KnowledgeStatus } from "../../lib/types.ts";
import { useAppInfo } from "../../lib/queries.ts";
import { DocSection } from "./postmortem-section.tsx";

function parentDir(path: string): string {
  const index = path.lastIndexOf("/");
  return index > 0 ? path.slice(0, index) : path;
}

export function PostmortemFilePreview({
  docId,
  projectId,
  status,
  title,
  summary,
  tags,
  contentMd,
  kind = "postmortem",
}: {
  docId: string;
  projectId: string | null;
  status: KnowledgeStatus;
  title: string;
  summary: string;
  tags: string[];
  contentMd: string;
  kind?: "topic" | "postmortem";
}) {
  const { data: appInfo } = useAppInfo();
  const project = projectId ?? "<projectId>";
  const root = appInfo
    ? `${parentDir(appInfo.dbPath)}/memory/${project}`
    : `<userData>/memory/${project}`;
  const subdir = kind === "topic" ? "topics" : "postmortems";
  const filePath = `${root}/${subdir}/${docId}.md`;
  const indexLine = `- ${subdir}/${docId}.md | ${
    title || "（未填写标题）"
  } | 涉及 ${tags.slice(0, 3).join("、") || "（未记录）"} | ${
    summary || "（未填写摘要）"
  }`;

  const timing =
    status === "draft"
      ? "草稿不会写入，也不会被加载。确认启用后约 300ms 写入文件；下一次规划时会参考它。"
      : status === "approved"
        ? "已启用：文件已写入。下一次规划时会参考它，最多读取 3 篇。"
        : "已停用：文件已清理，不再加载。";

  async function copyPath() {
    try {
      await navigator.clipboard.writeText(filePath);
      toast.success("已复制文件路径");
    } catch {
      toast.error("复制失败");
    }
  }

  return (
    <DocSection
      title="预览"
      hint="启用后保存为这个 Markdown 文件"
      tone="preview"
    >
      <div className="flex flex-col gap-3 text-caption">
        <div className="overflow-hidden rounded-md border border-line bg-app">
          <div className="flex items-start gap-2 border-b border-line bg-surface-selected/50 px-3 py-2">
            <FileText className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
            <p className="min-w-0 flex-1 break-all font-mono text-caption text-ink-2">
              {filePath}
            </p>
            <button
              type="button"
              aria-label="复制文件路径"
              title="复制文件路径"
              onClick={() => void copyPath()}
              className="shrink-0 rounded p-1 text-ink-3 hover:bg-surface-hover hover:text-ink"
            >
              <Copy className="size-3.5" />
            </button>
          </div>
          <pre className="max-h-[280px] overflow-auto px-3 py-2 font-mono text-micro whitespace-pre-wrap text-ink-2">
            {contentMd}
          </pre>
        </div>

        <div>
          <p className="text-caption text-ink-3">注入到 Plan 的提示词</p>
          <pre className="mt-1 overflow-auto rounded-md bg-surface-selected/50 px-2 py-1.5 font-mono text-micro whitespace-pre-wrap text-ink-2">
            {indexLine}
          </pre>
        </div>

        <p className="text-caption text-ink-3">{timing}</p>
      </div>
    </DocSection>
  );
}
