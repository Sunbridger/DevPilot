import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Command } from "cmdk";
import { useEffect, useMemo, useState } from "react";
import { BookOpen, CircleDot, FolderKanban, Settings } from "lucide-react";
import {
  issueFilterForTab,
  navActions,
  readStoredIssueTab,
} from "../../app/navigation.ts";
import { useIssues, usePostmortems, useProjects } from "../../lib/queries.ts";
import { filterByQuery } from "../../lib/command-search.ts";
import { StatusIcon } from "../ui/status-icon.tsx";
import { fileName } from "../../lib/format.ts";

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [search, setSearch] = useState("");
  const query = useDebounced(search, 160);
  const { data: issues } = useIssues({ q: query });
  const { data: projects } = useProjects();
  const { data: postmortems } = usePostmortems(null, null);

  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  const filtered = useMemo(() => (issues ?? []).slice(0, 8), [issues]);
  const filteredProjects = useMemo(
    () =>
      filterByQuery(
        projects ?? [],
        query,
        (project) => `${project.name} ${project.path}`,
      ).slice(0, 5),
    [projects, query],
  );
  const filteredPostmortems = useMemo(
    () =>
      filterByQuery(
        postmortems ?? [],
        query,
        (row) => `${row.title} ${row.summary ?? ""}`,
      ).slice(0, 5),
    [postmortems, query],
  );

  function run(action: () => void) {
    onOpenChange(false);
    action();
  }

  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-40 bg-black/20" />
        <BaseDialog.Popup className="fixed top-[16%] left-1/2 z-50 w-[620px] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-surface shadow-float outline-none">
          <BaseDialog.Title className="sr-only">命令面板</BaseDialog.Title>
          <Command
            shouldFilter={false}
            className="flex max-h-[520px] flex-col"
            label="命令面板"
          >
            <Command.Input
              autoFocus
              value={search}
              onValueChange={setSearch}
              placeholder="搜索问题、项目或执行动作…"
              className="h-11 w-full border-b border-line-soft bg-transparent px-4 text-body text-ink outline-none placeholder:text-ink-faint"
            />
            <Command.List className="min-h-0 flex-1 overflow-y-auto p-2">
              <Command.Empty className="px-3 py-8 text-center text-caption text-ink-3">
                没有匹配结果
              </Command.Empty>

              {search.trim() ? null : (
                <Group heading="动作">
                  <Row
                    icon={<CircleDot className="size-3.5" />}
                    label="打开问题列表"
                    onSelect={() =>
                      run(() =>
                        navActions.reset({
                          kind: "issues",
                          filter: issueFilterForTab(readStoredIssueTab()),
                        }),
                      )
                    }
                  />
                  <Row
                    icon={<FolderKanban className="size-3.5" />}
                    label="打开项目"
                    onSelect={() =>
                      run(() => navActions.reset({ kind: "projects" }))
                    }
                  />
                  <Row
                    icon={<Settings className="size-3.5" />}
                    label="打开设置"
                    onSelect={() =>
                      run(() => navActions.reset({ kind: "settings" }))
                    }
                  />
                </Group>
              )}

              {filtered.length > 0 ? (
                <Group heading="问题">
                  {filtered.map((issue) => (
                    <Row
                      key={issue.id}
                      icon={<StatusIcon stage={issue.stage} cancelled={issue.latestTaskStatus === "CANCELLED"} />}
                      label={`${issue.identifier}  ${issue.title}`}
                      hint={issue.projectName ?? undefined}
                      onSelect={() =>
                        run(() =>
                          navActions.navigate({
                            kind: "issue",
                            id: issue.id,
                          }),
                        )
                      }
                    />
                  ))}
                </Group>
              ) : null}

              {filteredProjects.length > 0 ? (
                <Group heading="项目">
                  {filteredProjects.map((project) => (
                    <Row
                      key={project.id}
                      icon={<FolderKanban className="size-3.5" />}
                      label={project.name}
                      hint={fileName(project.path)}
                      onSelect={() =>
                        run(() =>
                          navActions.reset({
                            kind: "issues",
                            filter: { projectId: project.id },
                          }),
                        )
                      }
                    />
                  ))}
                </Group>
              ) : null}

              {filteredPostmortems.length > 0 ? (
                <Group heading="复盘">
                  {filteredPostmortems.map((row) => (
                    <Row
                      key={row.id}
                      icon={<BookOpen className="size-3.5" />}
                      label={row.title}
                      hint={row.projectName ?? undefined}
                      onSelect={() =>
                        run(() =>
                          navActions.navigate({
                            kind: "postmortem",
                            id: row.id,
                          }),
                        )
                      }
                    />
                  ))}
                </Group>
              ) : null}
            </Command.List>
          </Command>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

function Group({
  heading,
  children,
}: {
  heading: string;
  children: React.ReactNode;
}) {
  return (
    <Command.Group
      heading={heading}
      className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-micro [&_[cmdk-group-heading]]:text-ink-3"
    >
      {children}
    </Command.Group>
  );
}

function Row({
  icon,
  label,
  hint,
  onSelect,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      onSelect={onSelect}
      className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-label text-ink data-[selected=true]:bg-surface-selected"
    >
      <span className="text-ink-3">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? <span className="text-micro text-ink-3">{hint}</span> : null}
    </Command.Item>
  );
}
