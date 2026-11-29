import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { call, onWorkerEvent } from "./bridge.ts";
import type {
  AgentStatus,
  AppInfo,
  IssueDetail,
  IssueStats,
  IssueSummary,
  KnowledgeStatus,
  MergeTargets,
  PostmortemDoc,
  PostmortemForTask,
  PostmortemSummary,
  Project,
  ProjectDataSource,
  ProjectHealth,
  Settings,
  TaskDetail,
  TaskEvent,
  TaskSummary,
  WorkerEvent,
} from "./types.ts";
import type { IssueFilter } from "../app/navigation.ts";

export const qk = {
  issues: (filter: IssueFilter) => ["issues", filter] as const,
  issue: (id: string) => ["issue", id] as const,
  tasks: ["tasks"] as const,
  task: (id: string) => ["task", id] as const,
  projects: ["projects"] as const,
  dataSource: (projectId: string) => ["data-source", projectId] as const,
  mergeTargets: (taskId: string) => ["merge-targets", taskId] as const,
  stats: ["stats"] as const,
  agent: ["agent"] as const,
  settings: ["settings"] as const,
  appInfo: ["app-info"] as const,
  postmortems: (projectId: string | null, status: KnowledgeStatus | null) =>
    ["postmortems", projectId, status] as const,
  postmortem: (id: string) => ["postmortem", id] as const,
  postmortemTask: (taskId: string) => ["postmortem-task", taskId] as const,
};

export function useIssues(filter: IssueFilter) {
  return useQuery({
    queryKey: qk.issues(filter),
    queryFn: () =>
      call<IssueSummary[]>("issues.list", {
        projectId: filter.projectId,
        severity: filter.severity || undefined,
        q: filter.q || undefined,
        statuses: filter.statuses,
        status: filter.stage,
      }),
    placeholderData: (previous) => previous,
  });
}

export function useIssue(id: string | null) {
  return useQuery({
    queryKey: qk.issue(id ?? ""),
    queryFn: () => call<IssueDetail>("issues.get", { issueId: id }),
    enabled: Boolean(id),
  });
}

export function useTasks() {
  return useQuery({
    queryKey: qk.tasks,
    queryFn: () => call<TaskSummary[]>("tasks.list", {}),
  });
}

export function useMergeTargets(taskId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: qk.mergeTargets(taskId ?? ""),
    queryFn: () => call<MergeTargets>("tasks.mergeTargets", { taskId }),
    enabled: enabled && Boolean(taskId),
    staleTime: 0,
  });
}

export function useTask(id: string | null) {
  return useQuery({
    queryKey: qk.task(id ?? ""),
    queryFn: () => call<TaskDetail>("tasks.get", { taskId: id }),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (!status) return 4000;
      if (
        status === "QUEUED" ||
        status === "PREPARING" ||
        status === "PLANNING" ||
        status === "EXECUTING" ||
        status === "VERIFYING"
      ) {
        return 3000;
      }
      return false;
    },
  });
}

export function useProjects() {
  return useQuery({
    queryKey: qk.projects,
    queryFn: () => call<Project[]>("projects.list"),
  });
}

export function useDataSource(projectId: string | null) {
  return useQuery({
    queryKey: qk.dataSource(projectId ?? ""),
    queryFn: () =>
      call<ProjectDataSource | null>("projects.dataSource.get", { projectId }),
    enabled: Boolean(projectId),
  });
}

export function useProjectHealth(id: string | null) {
  return useQuery({
    queryKey: ["project-health", id ?? ""],
    queryFn: () => call<ProjectHealth>("projects.health", { id }),
    enabled: Boolean(id),
  });
}

export function useStats() {
  return useQuery({
    queryKey: qk.stats,
    queryFn: () => call<IssueStats>("issues.stats"),
    refetchInterval: 15_000,
  });
}

export function useAgentStatus() {
  return useQuery({
    queryKey: qk.agent,
    queryFn: () => call<AgentStatus>("agent.status"),
    refetchInterval: 10_000,
  });
}

export function useSettings() {
  return useQuery({
    queryKey: qk.settings,
    queryFn: () => call<Settings>("settings.get"),
  });
}

export function useAppInfo() {
  return useQuery({
    queryKey: qk.appInfo,
    queryFn: () => call<AppInfo>("app.info"),
  });
}

export function usePostmortems(
  projectId: string | null,
  status: KnowledgeStatus | null,
) {
  return useQuery({
    queryKey: qk.postmortems(projectId, status),
    queryFn: () =>
      call<PostmortemSummary[]>("knowledge.list", {
        projectId: projectId ?? undefined,
        status: status ?? undefined,
      }),
    placeholderData: (previous) => previous,
    refetchOnMount: "always",
  });
}

export function usePostmortem(id: string | null) {
  return useQuery({
    queryKey: qk.postmortem(id ?? ""),
    queryFn: () => call<PostmortemDoc | null>("knowledge.get", { id }),
    enabled: Boolean(id),
  });
}

export function usePostmortemForTask(taskId: string | null) {
  return useQuery({
    queryKey: qk.postmortemTask(taskId ?? ""),
    queryFn: () =>
      call<PostmortemForTask>("knowledge.forTask", { taskId }),
    enabled: Boolean(taskId),
    refetchInterval: (query) => {
      const state = query.state.data?.job?.state;
      return state === "pending" || state === "running" ? 3000 : false;
    },
  });
}

export function useTaskEvents(taskId: string | null): TaskEvent[] {
  const [events, setEvents] = useState<TaskEvent[]>([]);

  useEffect(() => {
    setEvents([]);
    if (!taskId) return;
    let alive = true;

    call<TaskEvent[]>("events.since", { taskId, sinceId: 0 })
      .then((seed) => {
        if (alive) setEvents(seed);
      })
      .catch(() => {
        /* ignore */
      });

    const off = onWorkerEvent((raw) => {
      const event = raw as WorkerEvent;
      if (event.type !== "task_event" || event.taskId !== taskId) return;
      setEvents((previous) =>
        previous.some((item) => item.id === event.event.id)
          ? previous
          : [...previous, event.event],
      );
    });

    return () => {
      alive = false;
      off();
    };
  }, [taskId]);

  return events;
}
