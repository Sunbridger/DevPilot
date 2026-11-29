import { useSyncExternalStore } from "react";
import type { IssueStage } from "@devpilot/shared";

export type IssueFilter = {
  stage?: IssueStage;
  statuses?: string[];
  projectId?: string;
  severity?: string;
  q?: string;
};

export type IssueTabKey =
  | "all"
  | "pending"
  | "running"
  | "todo"
  | "completed"
  | "failed";

export const ISSUE_TABS: Array<{
  key: IssueTabKey;
  label: string;
  filter: IssueFilter;
  stage?: IssueStage;
}> = [
  { key: "all", label: "全部问题", filter: {} },
  {
    key: "pending",
    label: "待审批",
    filter: { statuses: ["PLAN_REVIEW"] },
    stage: "plan_review",
  },
  {
    key: "running",
    label: "运行中",
    filter: { statuses: ["PREPARING", "PLANNING", "EXECUTING", "VERIFYING"] },
    stage: "executing",
  },
  {
    key: "todo",
    label: "待处理",
    filter: { stage: "todo" },
    stage: "todo",
  },
  {
    key: "completed",
    label: "已完成",
    filter: { stage: "completed" },
    stage: "completed",
  },
  {
    key: "failed",
    label: "失败",
    filter: { stage: "failed" },
    stage: "failed",
  },
];

const ISSUE_TAB_STORAGE_KEY = "devpilot.issues.tab";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function sameList(a?: string[], b?: string[]): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function sameStatusFilter(a: IssueFilter, b: IssueFilter): boolean {
  return a.stage === b.stage && sameList(a.statuses, b.statuses);
}

export function issueFilterForTab(key: IssueTabKey): IssueFilter {
  return ISSUE_TABS.find((tab) => tab.key === key)?.filter ?? {};
}

export function issueTabFromFilter(filter: IssueFilter): IssueTabKey {
  const match = ISSUE_TABS.find((tab) =>
    sameStatusFilter(tab.filter, filter),
  );
  return match?.key ?? "all";
}

export function readStoredIssueTab(): IssueTabKey {
  const raw = storage()?.getItem(ISSUE_TAB_STORAGE_KEY);
  return ISSUE_TABS.some((tab) => tab.key === raw)
    ? (raw as IssueTabKey)
    : "all";
}

export function storeIssueTab(key: IssueTabKey): void {
  storage()?.setItem(ISSUE_TAB_STORAGE_KEY, key);
}

export type Route =
  | { kind: "issues"; filter: IssueFilter }
  | { kind: "issue"; id: string; taskId?: string }
  | { kind: "projects" }
  | { kind: "postmortems" }
  | { kind: "postmortem"; id: string }
  | { kind: "settings"; section?: string };

export interface NavState {
  route: Route;
  history: Route[];
  index: number;
}

const MAX_HISTORY = 50;

function sameRoute(a: Route, b: Route): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function initialNavState(): NavState {
  const route: Route = {
    kind: "issues",
    filter: issueFilterForTab(readStoredIssueTab()),
  };
  return { route, history: [route], index: 0 };
}

export function navigateTo(state: NavState, route: Route): NavState {
  if (sameRoute(state.route, route)) return state;
  const history = [...state.history.slice(0, state.index + 1), route].slice(
    -MAX_HISTORY,
  );
  return { route, history, index: history.length - 1 };
}

export function replaceRoute(state: NavState, route: Route): NavState {
  if (sameRoute(state.route, route)) return state;
  const history = state.history.slice();
  history[state.index] = route;
  return { ...state, route, history };
}

export function resetTo(route: Route): NavState {
  return { route, history: [route], index: 0 };
}

export function goBack(state: NavState): NavState {
  if (state.index <= 0) return state;
  const index = state.index - 1;
  return { ...state, index, route: state.history[index]! };
}

export function goForward(state: NavState): NavState {
  if (state.index >= state.history.length - 1) return state;
  const index = state.index + 1;
  return { ...state, index, route: state.history[index]! };
}

let state = initialNavState();
const listeners = new Set<() => void>();

function commit(next: NavState): void {
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener();
}

export const navActions = {
  navigate(route: Route): void {
    commit(navigateTo(state, route));
  },
  replace(route: Route): void {
    commit(replaceRoute(state, route));
  },
  reset(route: Route): void {
    commit(resetTo(route));
  },
  back(): void {
    commit(goBack(state));
  },
  forward(): void {
    commit(goForward(state));
  },
};

export function useNav(): NavState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}

export function useRoute(): Route {
  return useNav().route;
}

const ROUTE_TITLES: Record<Route["kind"], string> = {
  issues: "问题",
  issue: "问题",
  projects: "项目",
  postmortems: "复盘",
  postmortem: "复盘",
  settings: "设置",
};

export function routeTitle(route: Route): string {
  return ROUTE_TITLES[route.kind];
}
