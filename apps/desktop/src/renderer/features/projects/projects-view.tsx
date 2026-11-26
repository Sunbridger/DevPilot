import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FolderKanban, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useProjects } from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import type { Project } from "../../lib/types.ts";
import {
  joinCommand,
  parseProjectCommands,
  splitCommand,
} from "../../lib/command.ts";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Card } from "../../components/ui/card.tsx";
import { Switch } from "../../components/ui/switch.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Field, Input } from "../../components/ui/field.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

export function ProjectsView() {
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-6">
        <div className="min-w-0">
          <h1 className="text-title font-semibold text-ink">项目</h1>
          <p className="text-caption text-ink-3">
            修复运行的来源仓库与 Agent 权限配置。
          </p>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto bg-canvas px-6 py-5 pb-8">
        <div className="mx-auto w-full max-w-[1100px]">
          <ProjectsSection />
        </div>
      </div>
    </section>
  );
}

function ProjectsSection() {
  const { data: projects, isLoading } = useProjects();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<{
    open: boolean;
    project: Project | null;
  }>({
    open: false,
    project: null,
  });
  const [confirmDemo, setConfirmDemo] = useState(false);
  const list = projects ?? [];
  const enabledCount = list.filter((project) => project.enabled).length;
  const issueTotal = list.reduce(
    (sum, project) => sum + project.issueCount,
    0,
  );

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
    await queryClient.invalidateQueries({ queryKey: ["stats"] });
    await queryClient.invalidateQueries({ queryKey: ["issues"] });
    await queryClient.invalidateQueries({ queryKey: ["tasks"] });
  }

  async function toggle(project: Project, enabled: boolean) {
    try {
      await call("projects.update", { id: project.id, enabled });
      await refresh();
    } catch (error) {
      toast.error(humanError(error));
    }
  }

  async function removeDemo() {
    try {
      await call("demo.remove");
      setConfirmDemo(false);
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ["agent"] });
      toast.success("示例数据已移除");
    } catch (error) {
      toast.error(humanError(error));
    }
  }

  function openRegister() {
    setDialog({ open: true, project: null });
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Stat label="项目" value={list.length} />
        <Stat label="已启用" value={enabledCount} />
        <Stat label="关联问题" value={issueTotal} />
        <Button
          variant="primary"
          size="sm"
          className="ml-auto"
          onClick={openRegister}
        >
          <Plus className="size-3.5" />
          注册项目
        </Button>
      </div>

      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 2 }).map((_, index) => (
            <Skeleton key={index} className="h-[150px] w-full" />
          ))}
        </div>
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-surface px-6 py-16">
          <EmptyState
            title="还没有项目"
            description="注册一个本地 Git 仓库，才能开始修复。"
            action={
              <Button variant="primary" onClick={openRegister}>
                <Plus className="size-3.5" />
                注册项目
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              onToggle={(enabled) => void toggle(project, enabled)}
              onEdit={() => setDialog({ open: true, project })}
              onRemoveDemo={() => setConfirmDemo(true)}
            />
          ))}
        </div>
      )}

      <ProjectDialog
        open={dialog.open}
        project={dialog.project}
        onOpenChange={(open) => setDialog((current) => ({ ...current, open }))}
        onSaved={() => void refresh()}
      />

      <Dialog
        open={confirmDemo}
        onOpenChange={setConfirmDemo}
        title="移除示例数据？"
        description="会删除示例项目、示例问题、相关运行记录和 worktree，无法撤销。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDemo(false)}>
              取消
            </Button>
            <Button variant="danger" onClick={() => void removeDemo()}>
              移除示例
            </Button>
          </>
        }
      >
        <p className="text-caption text-ink-2">
          你自己创建的问题和项目不受影响。
        </p>
      </Dialog>
    </>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-[112px] rounded-lg border border-line bg-surface px-4 py-2.5">
      <p className="text-micro text-ink-3">{label}</p>
      <p className="mt-0.5 text-title-sm font-semibold text-ink tabular">
        {value}
      </p>
    </div>
  );
}

function ProjectCard({
  project,
  onToggle,
  onEdit,
  onRemoveDemo,
}: {
  project: Project;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onRemoveDemo: () => void;
}) {
  const missingTest = !parseProjectCommands(project.commands).test?.length;

  return (
    <Card elevation="raised" className="flex flex-col p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <FolderKanban className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-label font-semibold text-ink">
              {project.name}
            </h2>
            {project.demo ? <Badge>示例</Badge> : null}
            {!project.enabled ? <Badge>已停用</Badge> : null}
          </div>
          <p className="mt-0.5 truncate font-mono text-micro text-ink-3">
            {project.path}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Badge>分支 {project.defaultBranch}</Badge>
            <Badge tone={project.allowBash ? "success" : "neutral"}>
              Bash {project.allowBash ? "允许" : "禁止"}
            </Badge>
            <Badge tone={project.allowNetwork ? "success" : "neutral"}>
              联网 {project.allowNetwork ? "允许" : "禁止"}
            </Badge>
            <Badge tone={project.useWorktree ? "accent" : "neutral"}>
              Worktree {project.useWorktree ? "启用" : "关闭"}
            </Badge>
            <span className="text-micro text-ink-3">
              {project.issueCount} 个问题
            </span>
          </div>
          {missingTest ? (
            <p className="mt-2 text-micro text-warning">
              未配置测试命令，自测会判定为失败
            </p>
          ) : null}
        </div>
        <Switch
          checked={project.enabled}
          onCheckedChange={onToggle}
          label={project.enabled ? "启用" : "停用"}
        />
      </div>

      <div className="mt-3 flex items-center justify-end gap-1 border-t border-line-soft pt-3">
        {project.demo ? (
          <Button variant="danger-ghost" size="sm" onClick={onRemoveDemo}>
            <Trash2 className="size-3.5" />
            移除示例
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" onClick={onEdit}>
          <Pencil className="size-3.5" />
          编辑
        </Button>
      </div>
    </Card>
  );
}

function ProjectDialog({
  open,
  project,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  project: Project | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [branch, setBranch] = useState("main");
  const [testCommand, setTestCommand] = useState("");
  const [baselineCommand, setBaselineCommand] = useState("");
  const [allowBash, setAllowBash] = useState(true);
  const [allowNetwork, setAllowNetwork] = useState(true);
  const [useWorktree, setUseWorktree] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const commands = parseProjectCommands(project?.commands);
    setName(project?.name ?? "");
    setPath(project?.path ?? "");
    setBranch(project?.defaultBranch ?? "main");
    setTestCommand(joinCommand(commands.test));
    setBaselineCommand(joinCommand(commands.baseline));
    setAllowBash(project?.allowBash ?? true);
    setAllowNetwork(project?.allowNetwork ?? true);
    setUseWorktree(project?.useWorktree ?? false);
  }, [open, project]);

  async function submit() {
    if (!name.trim() || saving) return;
    if (!project && !path.trim()) return;
    setSaving(true);
    try {
      const commands = parseProjectCommands(project?.commands);
      const test = splitCommand(testCommand);
      const baseline = splitCommand(baselineCommand);
      if (test.length) commands.test = test;
      else delete commands.test;
      if (baseline.length) commands.baseline = baseline;
      else delete commands.baseline;

      if (project) {
        await call("projects.update", {
          id: project.id,
          name: name.trim(),
          defaultBranch: branch.trim() || "main",
          commands,
          allowBash,
          allowNetwork,
          useWorktree,
        });
      } else {
        await call("projects.register", {
          name: name.trim(),
          path: path.trim(),
          defaultBranch: branch.trim() || "main",
          commands,
          allowBash,
          allowNetwork,
          useWorktree,
        });
      }
      onSaved();
      onOpenChange(false);
      toast.success(project ? "项目已更新" : "项目已注册");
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
      title={project ? "编辑项目" : "注册项目"}
      description="指向一个已有的本地 Git 仓库。未启用 Worktree 时，Agent 会直接修改项目工作区。"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={!name.trim() || (!project && !path.trim()) || saving}
            onClick={() => void submit()}
          >
            {saving ? <Spinner className="text-primary-foreground" /> : null}
            {project ? "保存" : "注册"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="名称">
          <Input value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        {!project ? (
          <Field label="仓库路径" hint="绝对路径，包含 .git。">
            <Input
              value={path}
              onChange={(event) => setPath(event.target.value)}
              placeholder="/Users/you/code/project"
              className="font-mono text-caption"
            />
          </Field>
        ) : (
          <Field label="路径">
            <Input value={project.path} readOnly className="font-mono text-caption opacity-60" />
          </Field>
        )}
        <Field label="默认分支">
          <Input value={branch} onChange={(event) => setBranch(event.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="测试命令" hint="自测阶段执行；留空会判定失败。">
            <Input
              value={testCommand}
              onChange={(event) => setTestCommand(event.target.value)}
              placeholder="npm test"
              className="font-mono text-caption"
            />
          </Field>
          <Field label="基线命令" hint="修改代码前执行，用于对比。">
            <Input
              value={baselineCommand}
              onChange={(event) => setBaselineCommand(event.target.value)}
              placeholder="npm test"
              className="font-mono text-caption"
            />
          </Field>
        </div>
        <p className="text-micro text-ink-3">
          命令按空格拆分为参数，支持引号；不经过 shell，所以 `&amp;&amp;`、管道不会生效。
        </p>

        <div className="rounded-lg border border-line bg-app px-3 py-2">
          <p className="mb-2 text-caption font-medium text-ink-2">Agent 权限</p>
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-caption text-ink">允许 Bash</p>
                <p className="text-micro text-ink-3">
                  关闭后 Agent 不能执行测试、构建或安装命令。
                </p>
              </div>
              <Switch checked={allowBash} onCheckedChange={setAllowBash} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-caption text-ink">允许联网</p>
                <p className="text-micro text-ink-3">
                  关闭时通过命令钩子拦截常见联网命令；无沙箱后无法 OS 级强制。
                </p>
              </div>
              <Switch checked={allowNetwork} onCheckedChange={setAllowNetwork} />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-caption text-ink">启用 Worktree</p>
                <p className="text-micro text-ink-3">
                  关闭时 Agent 直接修改项目工作区；开启后每个任务使用独立 worktree。
                </p>
              </div>
              <Switch checked={useWorktree} onCheckedChange={setUseWorktree} />
            </div>
          </div>
          <p className="mt-2 text-micro text-ink-3">
            工具固定为 Read / Edit / Write / Grep / Glob
            {allowBash ? " / Bash" : ""}。
          </p>
        </div>
      </div>
    </Dialog>
  );
}
