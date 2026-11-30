import type { IssueStage } from "@devpilot/shared";
import type { TaskStatus } from "./types.ts";

export const STAGE_LABEL: Record<IssueStage, string> = {
  todo: "待处理",
  plan_review: "方案待审",
  executing: "修复中",
  verifying: "自测中",
  completed: "已完成",
  failed: "失败",
};

/** 数据源类型的人类可读名称。 */
export const SOURCE_LABEL: Record<string, string> = {
  sentry: "Sentry",
  manual: "手动",
};

export const TASK_LABEL: Record<TaskStatus, string> = {
  QUEUED: "排队中",
  PREPARING: "准备工作区",
  PLANNING: "生成方案",
  PLAN_REVIEW: "等待审批",
  EXECUTING: "修复中",
  VERIFYING: "自测中",
  COMPLETED: "已完成",
  FAILED: "失败",
  CANCELLED: "已取消",
};

export const STEP_LABEL: Record<string, string> = {
  FETCH_ISSUE: "读取问题",
  RESOLVE_PROJECT: "解析项目",
  CREATE_WORKTREE: "创建工作区",
  INSTALL_DEPS: "安装依赖",
  RUN_PLAN: "生成方案",
  RUN_EXECUTE: "修改代码",
  BASELINE_TESTS: "基线测试",
  RUN_TESTS: "运行测试",
  VERIFY_TESTS: "验证测试",
  COLLECT_DIFF: "收集改动",
  WRITE_REPORT: "写入报告",
};

/** 任务触发方式：手工点「开始修复」= manual；自动修复 sweep = auto。 */
export const TRIGGER_LABEL: Record<string, string> = {
  manual: "手动",
  auto: "自动",
};

/** 自动修复被跳过的原因；与 worker 的 autofix_blocked 值一一对应。 */
export const AUTOFIX_BLOCK_REASON_LABEL: Record<string, string> = {
  release_missing: "未取到 release",
  release_forbidden: "无权限读取 release",
  commit_missing: "本地缺少该 commit",
};

export function autofixBlockLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return AUTOFIX_BLOCK_REASON_LABEL[reason] ?? reason;
}

export const FLOW_STEPS: Array<{ key: string; label: string }> = [
  { key: "issue", label: "准备" },
  { key: "plan", label: "方案" },
  { key: "fix", label: "修复" },
  { key: "verify", label: "自测" },
  { key: "done", label: "完成" },
];
