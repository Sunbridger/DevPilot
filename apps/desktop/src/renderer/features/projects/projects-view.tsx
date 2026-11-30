import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  FolderOpen,
  MoreHorizontal,
  Plug,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useDataSource, useProjects } from "../../lib/queries.ts";
import { call } from "../../lib/bridge.ts";
import { humanError } from "../../lib/errors.ts";
import { timeAgo } from "../../lib/format.ts";
import type {
  DataSourceTestResult,
  Project,
  ProjectDataSource,
  Severity,
} from "../../lib/types.ts";
import {
  joinCommand,
  parseProjectCommands,
  splitCommand,
} from "../../lib/command.ts";
import { cn } from "../../lib/utils.ts";
import { Button } from "../../components/ui/button.tsx";
import { IconButton } from "../../components/ui/icon-button.tsx";
import { Switch } from "../../components/ui/switch.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Field, Input } from "../../components/ui/field.tsx";
import { Dropdown } from "../../components/ui/dropdown.tsx";
import { Menu, MenuItem } from "../../components/ui/menu.tsx";
import { Skeleton } from "../../components/ui/skeleton.tsx";
import { EmptyState } from "../../components/ui/empty.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";

function baseName(path: string): string {
  return path.replace(/\/+$/, "").split("/").pop() ?? "";
}

export function ProjectsView() {
  const { data: projects, isLoading } = useProjects();
  const queryClient = useQueryClient();
  const list = projects ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmDemo, setConfirmDemo] = useState(false);
  const dirtyRef = useRef(false);

  function guardDiscard(next: () => void) {
    if (
      dirtyRef.current &&
      !window.confirm("有未保存的修改，切换后不会保留。")
    ) {
      return;
    }
    dirtyRef.current = false;
    next();
  }

  function beginCreate() {
    guardDiscard(() => setCreating(true));
  }

  function selectProject(projectId: string) {
    if (!creating && projectId === selectedId) return;
    guardDiscard(() => {
      setCreating(false);
      setSelectedId(projectId);
    });
  }

  const selected = creating
    ? null
    : (list.find((project) => project.id === selectedId) ?? null);

  useEffect(() => {
    if (creating) return;
    if (selectedId && list.some((project) => project.id === selectedId)) return;
    setSelectedId(list[0]?.id ?? null);
  }, [creating, list, selectedId]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["projects"] });
    await queryClient.invalidateQueries({ queryKey: ["data-source"] });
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
      dirtyRef.current = false;
      setSelectedId(null);
      await queryClient.invalidateQueries({ queryKey: ["agent"] });
      await refresh();
      toast.success("示例数据已移除");
    } catch (error) {
      toast.error(humanError(error));
    }
  }

  async function removeProject() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await call("projects.delete", { id: deleteTarget.id });
      setDeleteTarget(null);
      dirtyRef.current = false;
      setSelectedId(null);
      await queryClient.invalidateQueries({ queryKey: ["agent"] });
      await refresh();
      toast.success("项目及其关联数据已删除");
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setDeleting(false);
    }
  }

  const enabledCount = list.filter((project) => project.enabled).length;

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-canvas">
      <header className="flex h-13 shrink-0 items-center justify-between gap-4 border-b border-line bg-surface px-6">
        <div className="min-w-0">
          <h1 className="text-title font-medium text-ink">项目</h1>
          <p className="text-caption text-ink-3">
            修复运行的来源仓库与 Agent 权限
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={beginCreate}>
          <Plus className="size-3.5" />
          注册项目
        </Button>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[300px] shrink-0 flex-col border-r border-line bg-app">
          <p className="px-4 py-3 text-caption text-ink-3">
            {list.length === 0
              ? "还没有项目"
              : `共 ${list.length} 个项目 · ${enabledCount} 个已启用`}
          </p>
          <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-4 [scrollbar-gutter:stable]">
            {isLoading ? (
              Array.from({ length: 3 }).map((_, index) => (
                <Skeleton key={index} className="h-14 w-full" />
              ))
            ) : (
              list.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  selected={!creating && project.id === selected?.id}
                  onSelect={() => selectProject(project.id)}
                />
              ))
            )}
          </div>
        </aside>

        <main className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          <div className="mx-auto w-full max-w-[840px] px-8 py-6">
            {isLoading ? (
              <div className="flex flex-col gap-3">
                <Skeleton className="h-7 w-1/3" />
                <Skeleton className="h-40 w-full" />
              </div>
            ) : !creating && list.length === 0 ? (
              <EmptyState
                title="还没有项目"
                description="注册一个本地 Git 仓库，才能开始修复。"
                action={
                  <Button variant="primary" onClick={beginCreate}>
                    <Plus className="size-3.5" />
                    注册项目
                  </Button>
                }
              />
            ) : creating || selected ? (
              <ProjectPanel
                key={selected?.id ?? "new"}
                project={selected}
                creating={creating}
                onToggle={(enabled) => selected && void toggle(selected, enabled)}
                onSaved={(projectId) => {
                  setCreating(false);
                  if (projectId) setSelectedId(projectId);
                  void refresh();
                }}
                onCancelCreate={() => setCreating(false)}
                onDelete={() => selected && setDeleteTarget(selected)}
                onRemoveDemo={() => setConfirmDemo(true)}
                onDirtyChange={(value) => {
                  dirtyRef.current = value;
                }}
              />
            ) : null}
          </div>
        </main>
      </div>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={`删除 ${deleteTarget?.name ?? "项目"}？`}
        description="会同时删除该项目关联的问题、数据源配置、运行记录与 worktree，无法撤销。"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
            >
              取消
            </Button>
            <Button
              variant="danger"
              onClick={() => void removeProject()}
              disabled={deleting}
            >
              {deleting ? "删除中…" : "删除项目"}
            </Button>
          </>
        }
      >
        <p className="font-mono text-caption text-ink-2">{deleteTarget?.path}</p>
      </Dialog>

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
    </section>
  );
}

function ProjectRow({
  project,
  selected,
  onSelect,
}: {
  project: Project;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "group flex cursor-pointer items-center gap-2.5 rounded-control px-2.5 py-2.5 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-accent focus-visible:ring-inset",
        selected
          ? "bg-surface-selected"
          : "hover:bg-surface-hover focus-visible:bg-surface-hover",
      )}
    >
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          project.enabled ? "bg-success" : "bg-ink-faint",
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-caption font-medium text-ink">
            {project.name}
          </span>
          {project.demo ? (
            <span className="shrink-0 text-caption text-ink-faint">示例</span>
          ) : null}
        </div>
        <p className="mt-0.5 truncate font-mono text-micro text-ink-3">
          {project.path}
        </p>
      </div>
    </div>
  );
}

function PanelSection({
  title,
  description,
  action,
  defaultOpen = true,
  children,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="overflow-hidden rounded-card border border-line bg-surface">
      <div className="flex items-start gap-3 px-4 py-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 items-start gap-2 text-left"
        >
          <ChevronDown
            className={cn(
              "mt-0.5 size-3.5 shrink-0 text-ink-3 transition-transform",
              !open && "-rotate-90",
            )}
          />
          <span className="min-w-0">
            <span className="block text-label font-medium text-ink-2">
              {title}
            </span>
            {description ? (
              <span className="mt-0.5 block text-caption leading-5 text-ink-3">
                {description}
              </span>
            ) : null}
          </span>
        </button>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {open ? (
        <div className="border-t border-line-soft px-4 py-3">{children}</div>
      ) : null}
    </section>
  );
}

function PermissionRow({
  title,
  description,
  checked,
  onCheckedChange,
  disabled,
}: {
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-6 border-t border-line-soft py-2.5 first:border-t-0">
      <div className="min-w-0">
        <p className="text-caption text-ink">{title}</p>
        <p className="mt-0.5 text-caption text-ink-3">{description}</p>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
      />
    </div>
  );
}

function projectSnapshot(
  project: Project | null,
  dataSource: ProjectDataSource | null | undefined,
): string {
  const commands = parseProjectCommands(project?.commands);
  const config = dataSource?.config;
  return JSON.stringify({
    name: project?.name ?? "",
    path: project?.path ?? "",
    branch: project?.defaultBranch ?? "main",
    testCommand: joinCommand(commands.test),
    baselineCommand: joinCommand(commands.baseline),
    allowBash: project?.allowBash ?? true,
    allowNetwork: project?.allowNetwork ?? true,
    useWorktree: project?.useWorktree ?? false,
    autoFix: project?.autoFix ?? false,
    autoFixRequireApproval: project?.autoFixRequireApproval ?? true,
    autoFixMinConfidence: project?.autoFixMinConfidence ?? "medium",
    autoFixMinSeverity: project?.autoFixMinSeverity ?? "high",
    autoFixMaxQueued: project?.autoFixMaxQueued ?? 1,
    autoFixDailyBudgetCny: project?.autoFixDailyBudgetCny ?? 20,
    autoSummary: project?.autoSummary ?? false,
    dsEnabled: dataSource?.enabled ?? false,
    dsBaseUrl: config?.baseUrl ?? "https://de.sentry.io",
    dsOrgSlug: config?.orgSlug ?? "",
    dsToken: "",
    dsProjectSlug: config?.projectSlug ?? "",
    dsQuery: config?.query ?? "is:unresolved",
    dsStatsPeriod: config?.statsPeriod ?? "14d",
    dsMaxPages: config?.maxPages ?? 2,
    dsIncludeStacktrace: config?.includeStacktrace ?? true,
    dsPollMinutes: Math.max(
      1,
      Math.round((dataSource?.pollMs ?? 300_000) / 60_000),
    ),
  });
}

export function ProjectPanel({
  project,
  creating,
  onToggle,
  onSaved,
  onCancelCreate,
  onDelete,
  onRemoveDemo,
  onDirtyChange,
}: {
  project: Project | null;
  creating: boolean;
  onToggle: (enabled: boolean) => void;
  onSaved: (projectId?: string) => void;
  onCancelCreate: () => void;
  onDelete: () => void;
  onRemoveDemo: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [branch, setBranch] = useState("main");
  const [testCommand, setTestCommand] = useState("");
  const [baselineCommand, setBaselineCommand] = useState("");
  const [allowBash, setAllowBash] = useState(true);
  const [allowNetwork, setAllowNetwork] = useState(true);
  const [useWorktree, setUseWorktree] = useState(false);
  const [autoFix, setAutoFix] = useState(false);
  const [autoFixRequireApproval, setAutoFixRequireApproval] = useState(true);
  const [autoFixMinConfidence, setAutoFixMinConfidence] = useState<
    "low" | "medium" | "high"
  >("medium");
  const [autoFixMinSeverity, setAutoFixMinSeverity] = useState<Severity>("high");
  const [autoFixMaxQueued, setAutoFixMaxQueued] = useState(1);
  const [autoFixDailyBudgetCny, setAutoFixDailyBudgetCny] = useState(20);
  const [autoSummary, setAutoSummary] = useState(false);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const queryClient = useQueryClient();

  const { data: dataSource } = useDataSource(project ? project.id : null);
  const [dsEnabled, setDsEnabled] = useState(false);
  const [dsBaseUrl, setDsBaseUrl] = useState("https://de.sentry.io");
  const [dsOrgSlug, setDsOrgSlug] = useState("");
  const [dsToken, setDsToken] = useState("");
  const [dsProjectSlug, setDsProjectSlug] = useState("");
  const [dsQuery, setDsQuery] = useState("is:unresolved");
  const [dsStatsPeriod, setDsStatsPeriod] = useState("14d");
  const [dsMaxPages, setDsMaxPages] = useState(2);
  const [dsIncludeStacktrace, setDsIncludeStacktrace] = useState(true);
  const [dsPollMinutes, setDsPollMinutes] = useState(5);
  const [remoteProjects, setRemoteProjects] = useState<
    DataSourceTestResult["projects"]
  >([]);
  const [dsTesting, setDsTesting] = useState(false);
  const [dsSyncing, setDsSyncing] = useState(false);
  function formSnapshot(token = dsToken) {
    return JSON.stringify({
      name,
      path,
      branch,
      testCommand,
      baselineCommand,
      allowBash,
      allowNetwork,
      useWorktree,
      autoFix,
      autoFixRequireApproval,
      autoFixMinConfidence,
      autoFixMinSeverity,
      autoFixMaxQueued,
      autoFixDailyBudgetCny,
      autoSummary,
      dsEnabled,
      dsBaseUrl,
      dsOrgSlug,
      dsToken: token,
      dsProjectSlug,
      dsQuery,
      dsStatsPeriod,
      dsMaxPages,
      dsIncludeStacktrace,
      dsPollMinutes,
    });
  }

  const snapshot = formSnapshot();
  const dirty =
    !creating && snapshot !== projectSnapshot(project, dataSource);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  // 只在切换项目时重置表单；后台刷新 projects 不覆盖正在编辑的输入
  useEffect(() => {
    const commands = parseProjectCommands(project?.commands);
    setName(project?.name ?? "");
    setPath(project?.path ?? "");
    setBranch(project?.defaultBranch ?? "main");
    setTestCommand(joinCommand(commands.test));
    setBaselineCommand(joinCommand(commands.baseline));
    setAllowBash(project?.allowBash ?? true);
    setAllowNetwork(project?.allowNetwork ?? true);
    setUseWorktree(project?.useWorktree ?? false);
    setAutoFix(project?.autoFix ?? false);
    setAutoFixRequireApproval(project?.autoFixRequireApproval ?? true);
    setAutoFixMinConfidence(project?.autoFixMinConfidence ?? "medium");
    setAutoFixMinSeverity(project?.autoFixMinSeverity ?? "high");
    setAutoFixMaxQueued(project?.autoFixMaxQueued ?? 1);
    setAutoFixDailyBudgetCny(project?.autoFixDailyBudgetCny ?? 20);
    setAutoSummary(project?.autoSummary ?? false);
  }, [project?.id]);

  const hasDataSource = Boolean(dataSource);
  useEffect(() => {
    const config = dataSource?.config;
    setDsEnabled(dataSource?.enabled ?? false);
    setDsBaseUrl(config?.baseUrl ?? "https://de.sentry.io");
    setDsOrgSlug(config?.orgSlug ?? "");
    setDsToken("");
    setDsProjectSlug(config?.projectSlug ?? "");
    setDsQuery(config?.query ?? "is:unresolved");
    setDsStatsPeriod(config?.statsPeriod ?? "14d");
    setDsMaxPages(config?.maxPages ?? 2);
    setDsIncludeStacktrace(config?.includeStacktrace ?? true);
    setDsPollMinutes(
      Math.max(1, Math.round((dataSource?.pollMs ?? 300_000) / 60_000)),
    );
    setRemoteProjects([]);
  }, [project?.id, hasDataSource]);

  const dsConfig = {
    baseUrl: dsBaseUrl.trim(),
    orgSlug: dsOrgSlug.trim(),
    token: dsToken,
    projectSlug: dsProjectSlug.trim(),
    query: dsQuery.trim() || undefined,
    statsPeriod: dsStatsPeriod.trim() || undefined,
    includeStacktrace: dsIncludeStacktrace,
    maxPages: dsMaxPages,
  };

  async function syncDataSourceNow() {
    if (!project) return;
    setDsSyncing(true);
    try {
      const result = await call<{ inserted: number; updated: number }>(
        "projects.dataSource.syncNow",
        { projectId: project.id },
      );
      toast.success(
        `同步完成：新增 ${result.inserted}，更新 ${result.updated}`,
      );
      await queryClient.invalidateQueries({ queryKey: ["data-source"] });
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
      await queryClient.invalidateQueries({ queryKey: ["issues"] });
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setDsSyncing(false);
    }
  }

  async function testDataSource() {
    setDsTesting(true);
    try {
      const result = await call<DataSourceTestResult>(
        "projects.dataSource.test",
        { projectId: project?.id, config: dsConfig },
      );
      setRemoteProjects(result.projects);
      toast.success(`连接成功：${result.organization.name}`);
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setDsTesting(false);
    }
  }

  async function pickDirectory() {
    if (picking) return;
    setPicking(true);
    try {
      const result = await call<{ path: string | null } | null>(
        "app.pickDirectory",
        { defaultPath: path.trim() || undefined },
      );
      const picked = result?.path;
      if (!picked) return;
      setPath(picked);
      if (!name.trim()) setName(baseName(picked));
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setPicking(false);
    }
  }

  const resolvedName = name.trim() || baseName(project?.path ?? path);
  const missingTest = !parseProjectCommands(project?.commands).test?.length;

  async function submit() {
    if (!resolvedName || saving) return;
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
          name: resolvedName,
          defaultBranch: branch.trim() || "main",
          commands,
          allowBash,
          allowNetwork,
          useWorktree: autoFix ? true : useWorktree,
          autoFix,
          autoFixRequireApproval,
          autoFixMinConfidence,
          autoFixMinSeverity,
          autoFixMaxQueued: Math.max(1, autoFixMaxQueued),
          autoFixDailyBudgetCny: Math.max(0, autoFixDailyBudgetCny),
          autoSummary,
        });
        if (dsEnabled || dataSource) {
          if (dsEnabled && (!dsOrgSlug.trim() || !dsProjectSlug.trim())) {
            throw new Error("启用同步前请填写组织 slug 和 Sentry 项目");
          }
          await call("projects.dataSource.update", {
            projectId: project.id,
            enabled: dsEnabled,
            config: dsConfig,
            pollMs: dsPollMinutes * 60_000,
          });
        }
        onSaved(project.id);
      } else {
        const updated = await call<Project[]>("projects.register", {
          name: resolvedName,
          path: path.trim(),
          defaultBranch: branch.trim() || "main",
          commands,
          allowBash,
          allowNetwork,
          useWorktree: autoFix ? true : useWorktree,
          autoFix,
          autoFixRequireApproval,
          autoFixMinConfidence,
          autoFixMinSeverity,
          autoFixMaxQueued: Math.max(1, autoFixMaxQueued),
          autoFixDailyBudgetCny: Math.max(0, autoFixDailyBudgetCny),
          autoSummary,
        });
        const created =
          updated.find((item) => item.path === path.trim()) ?? null;
        onSaved(created?.id);
      }
      setName(resolvedName);
      setBranch(branch.trim() || "main");
      setTestCommand(joinCommand(commands.test));
      setBaselineCommand(joinCommand(commands.baseline));
      setUseWorktree(autoFix ? true : useWorktree);
      setAutoFixMaxQueued(Math.max(1, autoFixMaxQueued));
      setAutoFixDailyBudgetCny(Math.max(0, autoFixDailyBudgetCny));
      setDsBaseUrl(dsBaseUrl.trim());
      setDsOrgSlug(dsOrgSlug.trim());
      setDsProjectSlug(dsProjectSlug.trim());
      setDsQuery(dsQuery.trim() || "is:unresolved");
      setDsStatsPeriod(dsStatsPeriod.trim() || "14d");
      setDsToken("");
      toast.success(project ? "项目已更新" : "项目已注册");
    } catch (error) {
      toast.error(humanError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto flex w-full flex-col gap-3 pb-4">
      <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
        <div className="min-w-0">
          <h2 className="truncate text-title-sm font-medium text-ink">
            {creating ? "注册项目" : (project?.name ?? "")}
          </h2>
          <p className="mt-1 truncate font-mono text-caption text-ink-3">
            {creating
              ? "指向一个已有的本地 Git 仓库"
              : (project?.path ?? "")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {project ? (
            <Switch
              checked={project.enabled}
              onCheckedChange={onToggle}
              label={project.enabled ? "已启用" : "已停用"}
            />
          ) : null}
          {project ? (
            <Menu
              align="end"
              trigger={
                <IconButton aria-label="项目操作">
                  <MoreHorizontal className="size-4" />
                </IconButton>
              }
            >
              {project.demo ? (
                <MenuItem danger onClick={onRemoveDemo}>
                  <span className="inline-flex items-center gap-2">
                    <Trash2 className="size-3.5" /> 移除示例
                  </span>
                </MenuItem>
              ) : (
                <MenuItem danger onClick={onDelete}>
                  <span className="inline-flex items-center gap-2">
                    <Trash2 className="size-3.5" /> 删除项目
                  </span>
                </MenuItem>
              )}
            </Menu>
          ) : null}
        </div>
      </div>

      <PanelSection title="仓库与命令">
        <Field label="名称">
          <Input value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        {creating ? (
          <Field label="仓库路径" hint="绝对路径，包含 .git">
            <div className="flex gap-2">
              <Input
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="/Users/you/code/project"
                className="flex-1 font-mono text-caption"
              />
              <Button
                variant="ghost"
                size="sm"
                disabled={picking}
                onClick={() => void pickDirectory()}
              >
                {picking ? <Spinner /> : <FolderOpen className="size-3.5" />}
                选择
              </Button>
            </div>
          </Field>
        ) : (
          <Field label="路径">
            <Input
              value={project?.path ?? ""}
              readOnly
              className="font-mono text-caption opacity-60"
            />
          </Field>
        )}
        <Field label="默认分支">
          <Input
            value={branch}
            onChange={(event) => setBranch(event.target.value)}
          />
        </Field>
        <div className="mt-3 border-t border-line-soft pt-3">
          <p className="mb-2 text-caption text-ink-3">
            按空格拆分为参数，支持引号；不经过 shell，&& 与管道不会生效
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="测试命令"
              hint={missingTest ? "未配置，自测会判定为失败" : "自测阶段执行"}
            >
              <Input
                value={testCommand}
                onChange={(event) => setTestCommand(event.target.value)}
                placeholder="npm test"
                className="font-mono text-caption"
              />
            </Field>
            <Field label="基线命令" hint="修改代码前执行，用于对比">
              <Input
                value={baselineCommand}
                onChange={(event) => setBaselineCommand(event.target.value)}
                placeholder="npm test"
                className="font-mono text-caption"
              />
            </Field>
          </div>
        </div>
      </PanelSection>

      <PanelSection
        title="Agent 权限"
        description={`工具固定为 Read / Edit / Write / Grep / Glob${
          allowBash ? " / Bash" : ""
        }`}
      >
        <div className="flex flex-col">
          <PermissionRow
            title="允许 Bash"
            description="关闭后 Agent 不能执行测试、构建或安装命令"
            checked={allowBash}
            onCheckedChange={setAllowBash}
          />
          <PermissionRow
            title="允许联网"
            description="关闭时通过命令钩子拦截常见联网命令；无沙箱后无法 OS 级强制"
            checked={allowNetwork}
            onCheckedChange={setAllowNetwork}
          />
          <PermissionRow
            title="启用 Worktree"
            description={
              autoFix
                ? "自动修复强制使用独立 worktree，避免污染项目工作区"
                : "关闭时 Agent 直接修改项目工作区；开启后每个任务使用独立 worktree"
            }
            checked={autoFix ? true : useWorktree}
            onCheckedChange={setUseWorktree}
            disabled={autoFix}
          />
        </div>
      </PanelSection>

      <PanelSection
        title="自动修复与复盘"
        description="同步到的新问题自动进入修复流程；修复成功后整理复盘"
        action={
          <Switch
            checked={autoFix}
            onCheckedChange={(checked) => {
              setAutoFix(checked);
              if (checked) setUseWorktree(true);
            }}
          />
        }
      >
        {autoFix ? (
        <div className="flex flex-col gap-3">
          <PermissionRow
            title="执行前需要人工审批"
            description="关闭后方案自动批准；置信度不足或高影响假设仍会转人工"
            checked={autoFixRequireApproval}
            onCheckedChange={setAutoFixRequireApproval}
          />
          {autoFixRequireApproval ? (
            <p className="text-caption text-ink-3">
              人工审批开启：置信度与假设只做展示，不参与自动批准。
            </p>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            {!autoFixRequireApproval ? (
              <Field label="最低置信度" hint="低于该值转人工">
                <Dropdown
                  ariaLabel="最低置信度"
                  value={autoFixMinConfidence}
                  onChange={(next) =>
                    setAutoFixMinConfidence(next as "low" | "medium" | "high")
                  }
                  options={[
                    { value: "low", label: "低" },
                    { value: "medium", label: "中" },
                    { value: "high", label: "高" },
                  ]}
                />
              </Field>
            ) : null}
            <Field label="最低严重度">
              <Dropdown
                ariaLabel="最低严重度"
                value={autoFixMinSeverity}
                onChange={(next) => setAutoFixMinSeverity(next as Severity)}
                options={[
                  { value: "critical", label: "严重" },
                  { value: "high", label: "高" },
                  { value: "medium", label: "中" },
                  { value: "low", label: "低" },
                ]}
              />
            </Field>
            <Field label="队列上限" hint="最多排队中的自动任务数">
              <Input
                type="number"
                min={1}
                max={20}
                value={autoFixMaxQueued}
                onChange={(event) =>
                  setAutoFixMaxQueued(Number(event.target.value) || 1)
                }
              />
            </Field>
            <Field label="每日预算（元）" hint="0 表示不限制">
              <Input
                type="number"
                min={0}
                value={autoFixDailyBudgetCny}
                onChange={(event) =>
                  setAutoFixDailyBudgetCny(Number(event.target.value) || 0)
                }
              />
            </Field>
          </div>
          <p className="text-caption text-ink-3">
            今日已用 ¥{(project?.autoFixSpentTodayCny ?? 0).toFixed(2)}
            {autoFixDailyBudgetCny > 0
              ? ` / ¥${autoFixDailyBudgetCny.toFixed(2)}`
              : " · 不限"}{" "}
            · 队列 {project?.autoFixQueued ?? 0} 个
          </p>
        </div>
        ) : null}
        <div className="mt-3 border-t border-line-soft pt-3">
          <PermissionRow
            title="自动生成复盘草稿"
            description="修复成功后自动生成；关闭后可在问题详情手动生成"
            checked={autoSummary}
            onCheckedChange={setAutoSummary}
          />
        </div>
      </PanelSection>

      {project ? (
        <PanelSection
          title="Sentry 数据源"
          description="同步该 Sentry 项目的问题，并自动绑定到本项目"
          action={
            <Switch checked={dsEnabled} onCheckedChange={setDsEnabled} />
          }
          defaultOpen={false}
        >
          {dsEnabled ? (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-3">
                <Field label="区域地址" hint="如 https://de.sentry.io">
                  <Input
                    value={dsBaseUrl}
                    onChange={(event) => setDsBaseUrl(event.target.value)}
                  />
                </Field>
                <Field label="组织 slug">
                  <Input
                    value={dsOrgSlug}
                    onChange={(event) => setDsOrgSlug(event.target.value)}
                  />
                </Field>
              </div>

              <Field
                label="Auth Token"
                hint={
                  dataSource
                    ? "留空沿用已保存的 token"
                    : "需要 event:read / project:read / org:read"
                }
              >
                <Input
                  type="password"
                  value={dsToken}
                  onChange={(event) => setDsToken(event.target.value)}
                  placeholder={dataSource ? "•••• 已保存" : "sntryu_…"}
                />
              </Field>

              <div className="flex flex-col gap-3">
                <div className="min-w-0">
                  {remoteProjects.length > 0 ? (
                    <Field label="Sentry 项目">
                      <Dropdown
                        ariaLabel="Sentry 项目"
                        value={dsProjectSlug}
                        onChange={setDsProjectSlug}
                        options={remoteProjects.map((item) => ({
                          value: item.slug,
                          label: `${item.name} (${item.slug})`,
                        }))}
                        placeholder="请选择"
                      />
                    </Field>
                  ) : (
                    <Field
                      label="Sentry 项目 slug"
                      hint="可先测试连接，再从列表里选"
                    >
                      <Input
                        value={dsProjectSlug}
                        onChange={(event) => setDsProjectSlug(event.target.value)}
                        placeholder="my-react-page"
                        className="font-mono text-caption"
                      />
                    </Field>
                  )}
                </div>
                <div className="flex items-center justify-end gap-2 border-t border-line-soft pt-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={dsTesting}
                    onClick={() => void testDataSource()}
                  >
                    {dsTesting ? <Spinner /> : <Plug className="size-3.5" />}
                    测试连接
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!dataSource || dsSyncing}
                    onClick={() => void syncDataSourceNow()}
                    title={dataSource ? "立即同步" : "先保存才能同步"}
                  >
                    {dsSyncing ? <Spinner /> : <RefreshCw className="size-3.5" />}
                    同步
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label="查询">
                  <Input
                    value={dsQuery}
                    onChange={(event) => setDsQuery(event.target.value)}
                  />
                </Field>
                <Field label="时间范围">
                  <Input
                    value={dsStatsPeriod}
                    onChange={(event) => setDsStatsPeriod(event.target.value)}
                  />
                </Field>
                <Field label="最多页数" hint="每页 100 条">
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    value={dsMaxPages}
                    onChange={(event) =>
                      setDsMaxPages(Number(event.target.value) || 2)
                    }
                  />
                </Field>
                <Field label="间隔（分钟）">
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    value={dsPollMinutes}
                    onChange={(event) =>
                      setDsPollMinutes(Number(event.target.value) || 5)
                    }
                  />
                </Field>
              </div>

              <div className="flex items-center justify-between gap-6 border-t border-line-soft pt-3">
                <div className="min-w-0">
                  <p className="text-caption text-ink">拉取堆栈</p>
                  <p className="mt-0.5 text-caption text-ink-3">
                    新问题会额外请求最新事件补全堆栈
                  </p>
                </div>
                <Switch
                  checked={dsIncludeStacktrace}
                  onCheckedChange={setDsIncludeStacktrace}
                />
              </div>
            </div>
          ) : null}

          {dataSource?.lastError ? (
            <p className="rounded-control border border-danger/25 bg-danger-soft px-2.5 py-1.5 text-caption text-danger-ink">
              最近错误：{dataSource.lastError}
            </p>
          ) : null}
          {dataSource?.lastWarning ? (
            <p className="rounded-control border border-warning/25 bg-warning-soft px-2.5 py-1.5 text-caption text-warning-ink">
              最近警告：{dataSource.lastWarning}
            </p>
          ) : null}
          <p className="text-caption text-ink-3">
            同步间隔 {dsPollMinutes} 分钟
            {dataSource?.lastSyncedAt
              ? ` · 最近同步 ${timeAgo(dataSource.lastSyncedAt)}`
              : ""}
          </p>
        </PanelSection>
      ) : null}

      <div className="sticky bottom-0 -mx-8 mt-2 flex items-center gap-2 border-t border-line bg-canvas px-8 py-3">
        <span className="mr-auto text-caption text-ink-3">
          {creating ? "" : dirty ? "未保存" : "已保存"}
        </span>
        {creating ? (
          <Button variant="ghost" onClick={onCancelCreate}>
            取消
          </Button>
        ) : null}
        <Button
          variant="primary"
          disabled={
            saving ||
            (creating
              ? !resolvedName || !path.trim()
              : !dirty)
          }
          onClick={() => void submit()}
        >
          {saving ? <Spinner className="text-primary-foreground" /> : null}
          {creating ? "注册项目" : "保存更改"}
        </Button>
      </div>
    </div>
  );
}
