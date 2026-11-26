import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { useProjects } from "../../lib/queries.ts";
import type { IssueDetail, Severity } from "../../lib/types.ts";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Dropdown } from "../../components/ui/dropdown.tsx";
import type { DropdownOption } from "../../components/ui/dropdown.tsx";
import { Field, Input, Textarea } from "../../components/ui/field.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { SEVERITY_OPTIONS } from "./severity-options.tsx";

export function IssueEditDialog({
  issue,
  open,
  onOpenChange,
}: {
  issue: IssueDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { data: projects } = useProjects();
  const [title, setTitle] = useState(issue.title);
  const [description, setDescription] = useState(issue.descriptionMd);
  const [severity, setSeverity] = useState<Severity>(issue.severity);
  const [projectId, setProjectId] = useState(issue.projectId ?? "");
  const [sourceUrl, setSourceUrl] = useState(issue.sourceUrl ?? "");
  const [stackTrace, setStackTrace] = useState(issue.stackTrace ?? "");
  const [saving, setSaving] = useState(false);
  const projectOptions: DropdownOption[] = [
    { value: "", label: "未绑定" },
    ...(projects ?? [])
      .filter((project) => project.enabled || project.id === issue.projectId)
      .map((project) => ({ value: project.id, label: project.name })),
  ];
  const selectedProject = projects?.find((project) => project.id === projectId);

  useEffect(() => {
    if (!open) return;
    setTitle(issue.title);
    setDescription(issue.descriptionMd);
    setSeverity(issue.severity);
    setProjectId(issue.projectId ?? "");
    setSourceUrl(issue.sourceUrl ?? "");
    setStackTrace(issue.stackTrace ?? "");
  }, [open, issue]);

  async function submit() {
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      await call("issues.update", {
        issueId: issue.id,
        title: title.trim(),
        descriptionMd: description,
        severity,
        projectId: projectId || null,
        sourceUrl: sourceUrl.trim() || null,
        stackTrace: stackTrace.trim() || null,
      });
      await queryClient.invalidateQueries({ queryKey: ["issue", issue.id] });
      await queryClient.invalidateQueries({ queryKey: ["issues"] });
      await queryClient.invalidateQueries({ queryKey: ["stats"] });
      toast.success("已保存");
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
      title={`编辑 ${issue.identifier}`}
      width="600px"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={!title.trim() || saving}
            onClick={() => void submit()}
          >
            {saving ? <Spinner className="text-primary-foreground" /> : null}
            保存
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="标题">
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={300}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="严重度">
            <Dropdown
              ariaLabel="严重度"
              value={severity}
              onChange={(next) => setSeverity(next as Severity)}
              options={SEVERITY_OPTIONS}
            />
          </Field>
          <Field label="项目" hint="变更只影响后续运行；已有任务仍指向原项目。">
            <Dropdown
              ariaLabel="项目"
              value={projectId}
              onChange={setProjectId}
              options={projectOptions}
              placeholder="未绑定"
            />
          </Field>
        </div>
        {selectedProject ? (
          <div className="rounded-md border border-line bg-app px-3 py-2 text-micro text-ink-3">
            <span className="font-medium text-ink-2">Agent 权限 </span>
            Bash {selectedProject.allowBash ? "允许" : "禁止"} · 联网{" "}
            {selectedProject.allowNetwork ? "允许" : "禁止"} · Worktree{" "}
            {selectedProject.useWorktree ? "启用" : "关闭"}
          </div>
        ) : null}
        <Field label="描述" hint="支持 Markdown。">
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="min-h-[160px]"
          />
        </Field>
        <Field label="来源链接">
          <Input
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
          />
        </Field>
        <Field label="堆栈 / 日志">
          <Textarea
            value={stackTrace}
            onChange={(event) => setStackTrace(event.target.value)}
            className="min-h-[120px] font-mono text-caption"
          />
        </Field>
      </div>
    </Dialog>
  );
}
