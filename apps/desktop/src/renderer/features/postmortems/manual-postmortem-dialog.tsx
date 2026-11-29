import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { toast } from "sonner";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { useAppInfo } from "../../lib/queries.ts";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Dropdown } from "../../components/ui/dropdown.tsx";
import type { DropdownOption } from "../../components/ui/dropdown.tsx";
import { Field, Input, Textarea } from "../../components/ui/field.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

function parentDir(path: string): string {
  const index = path.lastIndexOf("/");
  return index > 0 ? path.slice(0, index) : path;
}

function newManualId(): string {
  const suffix =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `pm_manual_${suffix}`;
}

export function ManualPostmortemDialog({
  open,
  onOpenChange,
  projects,
  defaultProjectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: Array<{ id: string; name: string }>;
  defaultProjectId: string;
}) {
  const queryClient = useQueryClient();
  const { data: appInfo } = useAppInfo();
  const [id, setId] = useState(newManualId);
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [status, setStatus] = useState<"draft" | "approved">("draft");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setId(newManualId());
    setProjectId(defaultProjectId || projects[0]?.id || "");
    setTitle("");
    setSummary("");
    setContentMd("");
    setStatus("draft");
  }, [open, defaultProjectId, projects]);

  async function submit() {
    if (saving || !projectId || !title.trim()) return;
    setSaving(true);
    try {
      await call("knowledge.create", {
        id,
        projectId,
        title: title.trim(),
        summary,
        contentMd,
        status,
      });
      await queryClient.invalidateQueries({ queryKey: ["postmortems"] });
      await queryClient.invalidateQueries({ queryKey: ["postmortem"] });
      toast.success(status === "approved" ? "复盘已创建并启用" : "复盘草稿已创建");
      onOpenChange(false);
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setSaving(false);
    }
  }

  const projectOptions: DropdownOption[] = projects.map((project) => ({
    value: project.id,
    label: project.name,
  }));
  const statusOptions: DropdownOption[] = [
    { value: "draft", label: "草稿，稍后确认" },
    { value: "approved", label: "直接启用" },
  ];
  const root = appInfo?.dbPath
    ? `${parentDir(appInfo.dbPath)}/memory/${projectId || "<projectId>"}`
    : `<userData>/memory/${projectId || "<projectId>"}`;
  const filePath = `${root}/postmortems/${id}.md`;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="新增复盘"
      description="手动记录一条项目经验；启用后会进入规划索引"
      width="640px"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={!projectId || !title.trim() || saving}
            onClick={() => void submit()}
          >
            {saving ? <Spinner className="text-primary-foreground" /> : null}
            保存
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="项目">
            <Dropdown
              ariaLabel="项目"
              value={projectId}
              onChange={setProjectId}
              options={projectOptions}
              placeholder="选择项目"
            />
          </Field>
          <Field label="保存为">
            <Dropdown
              ariaLabel="保存为"
              value={status}
              onChange={(next) => setStatus(next as "draft" | "approved")}
              options={statusOptions}
            />
          </Field>
        </div>

        <div className="flex items-start gap-2 rounded-md border border-line bg-app px-3 py-2">
          <FileText className="mt-0.5 size-3.5 shrink-0 text-ink-3" />
          <p className="min-w-0 break-all font-mono text-micro leading-5 text-ink-3">
            {filePath}
          </p>
        </div>

        <Field label="标题">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="例如：登录后刷新导致 401 循环"
            maxLength={300}
          />
        </Field>
        <Field label="摘要" hint="列表与规划时使用，建议 80 字以内">
          <Textarea
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            placeholder="一句话说明根因或有效做法"
            maxLength={500}
            className="min-h-[64px] resize-none"
          />
        </Field>
        <Field label="正文" hint="Markdown">
          <Textarea
            value={contentMd}
            onChange={(event) => setContentMd(event.target.value)}
            placeholder="问题、根因、错误做法、有效做法、来源…"
            className="min-h-[240px] font-mono text-caption"
          />
        </Field>
      </div>
    </Dialog>
  );
}
