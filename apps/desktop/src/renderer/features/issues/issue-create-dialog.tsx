import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { useProjects } from "../../lib/queries.ts";
import { navActions } from "../../app/navigation.ts";
import type { IssueDetail, Severity } from "../../lib/types.ts";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Dropdown } from "../../components/ui/dropdown.tsx";
import type { DropdownOption } from "../../components/ui/dropdown.tsx";
import { Field, Input, Textarea } from "../../components/ui/field.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import { SEVERITY_OPTIONS } from "./severity-options.tsx";

export function IssueCreateDialog({
  open,
  onOpenChange,
  defaultProjectId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultProjectId?: string;
}) {
  const { data: projects } = useProjects();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<Severity>("medium");
  const [projectId, setProjectId] = useState(defaultProjectId ?? "");
  const [sourceUrl, setSourceUrl] = useState("");
  const [stackTrace, setStackTrace] = useState("");
  const [saving, setSaving] = useState(false);
  const projectOptions: DropdownOption[] = (projects ?? [])
    .filter((project) => project.enabled)
    .map((project) => ({ value: project.id, label: project.name }));
  const selectedProject = projects?.find((project) => project.id === projectId);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setDescription("");
    setSeverity("medium");
    setProjectId(defaultProjectId ?? "");
    setSourceUrl("");
    setStackTrace("");
  }, [open, defaultProjectId]);

  useEffect(() => {
    if (!open) return;
    setProjectId(
      (current) =>
        current || projects?.find((project) => project.enabled)?.id || "",
    );
  }, [open, projects]);

  async function submit() {
    if (!title.trim() || !projectId || saving) return;
    setSaving(true);
    try {
      const issue = await call<IssueDetail>("issues.create", {
        title: title.trim(),
        descriptionMd: description,
        severity,
        projectId,
        sourceUrl: sourceUrl.trim() || undefined,
        stackTrace: stackTrace.trim() || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ["issues"] });
      await queryClient.invalidateQueries({ queryKey: ["stats"] });
      toast.success(`已创建 ${issue.identifier}`);
      onOpenChange(false);
      navActions.navigate({ kind: "issue", id: issue.id });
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
      title="新建问题"
      description="手工录入的问题会标记为 manual 来源，可以直接进入修复流程。"
      width="600px"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={!title.trim() || !projectId || saving}
            onClick={() => void submit()}
          >
            {saving ? <Spinner className="text-primary-foreground" /> : null}
            创建问题
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="标题">
          <Input
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="一句话说明发生了什么"
            maxLength={300}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                void submit();
              }
            }}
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
          <Field label="项目" hint="必须绑定项目；Agent 按该项目的权限运行。">
            <Dropdown
              ariaLabel="项目"
              value={projectId}
              onChange={setProjectId}
              options={projectOptions}
              placeholder="请选择项目"
            />
          </Field>
        </div>

        {!projects?.some((project) => project.enabled) ? (
          <p className="rounded-md border border-warning/25 bg-warning-soft px-3 py-2 text-caption text-warning">
            还没有可用项目。请先在「项目」模块注册并启用一个项目，才能创建问题。
          </p>
        ) : selectedProject ? (
          <div className="rounded-md border border-line bg-app px-3 py-2 text-micro text-ink-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium text-ink-2">Agent 权限</span>
              <span>Bash {selectedProject.allowBash ? "允许" : "禁止"}</span>
              <span>联网 {selectedProject.allowNetwork ? "允许" : "禁止"}</span>
              <span>
                Worktree{" "}
                {selectedProject.useWorktree
                  ? "启用"
                  : "关闭（直接修改项目工作区）"}
              </span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-ink-3">
              Read / Edit / Write / Grep / Glob
              {selectedProject.allowBash ? " / Bash" : ""}
            </p>
          </div>
        ) : null}

        <Field label="描述" hint="支持 Markdown。">
          <Textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="复现步骤、期望行为、相关上下文…"
            className="min-h-[140px]"
          />
        </Field>

        <Field label="来源链接">
          <Input
            value={sourceUrl}
            onChange={(event) => setSourceUrl(event.target.value)}
            placeholder="https://…（可选）"
          />
        </Field>

        <Field label="堆栈 / 日志" hint="原样保存，在详情页折叠展示。">
          <Textarea
            value={stackTrace}
            onChange={(event) => setStackTrace(event.target.value)}
            placeholder="TypeError: …"
            className="min-h-[100px] font-mono text-caption"
          />
        </Field>
      </div>
    </Dialog>
  );
}
