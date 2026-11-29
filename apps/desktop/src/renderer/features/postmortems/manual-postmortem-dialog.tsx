import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Field, Input, Select, Textarea } from "../../components/ui/field.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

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
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [contentMd, setContentMd] = useState("");
  const [status, setStatus] = useState<"draft" | "approved">("draft");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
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
            <Select
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="保存为">
            <Select
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as "draft" | "approved")
              }
            >
              <option value="draft">草稿，稍后确认</option>
              <option value="approved">直接启用</option>
            </Select>
          </Field>
        </div>
        <Field label="标题">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={300}
          />
        </Field>
        <Field label="摘要" hint="列表与规划时使用，建议 80 字以内">
          <Textarea
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            maxLength={500}
            className="min-h-[64px] resize-none"
          />
        </Field>
        <Field label="正文" hint="Markdown">
          <Textarea
            value={contentMd}
            onChange={(event) => setContentMd(event.target.value)}
            className="min-h-[240px] font-mono text-caption"
          />
        </Field>
      </div>
    </Dialog>
  );
}
