import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { buildGuardHooks } from "./guards/hook.ts";

/** 与在本项目目录直接运行 Claude Code 一致：加载 user/project/local 设置、CLAUDE.md 与 hooks。 */
const SETTING_SOURCES = ["user", "project", "local"] as const;

export interface PlanPolicyContext {
  cwd: string;
  /** 额外只读目录（错题本投影）；只放开读，不放开写 */
  readableDirs?: string[];
}

export interface ExecutePolicyContext {
  cwd: string;
  /** 项目级权限；缺省为允许 Bash、允许联网 */
  allowBash?: boolean;
  allowNetwork?: boolean;
}

/**
 * 只读阶段：工具面里根本没有 Bash / Edit / Write。
 * 这不是提示词约束，而是能力层约束。
 */
export function buildPlanOptions(ctx: PlanPolicyContext): Options {
  const readableDirs = (ctx.readableDirs ?? []).filter(Boolean);
  return {
    cwd: ctx.cwd,
    permissionMode: "dontAsk",
    tools: ["Read", "Grep", "Glob"],
    disallowedTools: ["Bash", "Write", "Edit", "NotebookEdit"],
    allowedTools: ["Read", "Grep", "Glob"],
    settingSources: [...SETTING_SOURCES],
    hooks: buildGuardHooks(
      ctx.cwd,
      readableDirs.length > 0 ? { allowedRoots: readableDirs } : {},
    ) as unknown as Options["hooks"],
    maxTurns: 8,
    maxBudgetUsd: 0.5,
    ...(readableDirs.length > 0
      ? { additionalDirectories: readableDirs }
      : {}),
    settings: {
      permissions: {
        blockReadsOutsideWorkingDirectories: true,
        blockWritesOutsideWorkingDirectories: true,
        ...(readableDirs.length > 0
          ? { blockReadsExemptPaths: readableDirs }
          : {}),
        deny: [],
      },
    } as unknown as Options["settings"],
  };
}

/** 复盘总结阶段：只读，tool surface 与 Plan 相同。 */
export function buildSummaryOptions(ctx: { cwd: string }): Options {
  return {
    cwd: ctx.cwd,
    permissionMode: "dontAsk",
    tools: ["Read", "Grep", "Glob"],
    disallowedTools: ["Bash", "Write", "Edit", "NotebookEdit"],
    allowedTools: ["Read", "Grep", "Glob"],
    settingSources: [...SETTING_SOURCES],
    hooks: buildGuardHooks(ctx.cwd) as unknown as Options["hooks"],
    maxTurns: 8,
    maxBudgetUsd: 0.5,
    settings: {
      permissions: {
        blockReadsOutsideWorkingDirectories: true,
        blockWritesOutsideWorkingDirectories: true,
        deny: [],
      },
    } as unknown as Options["settings"],
  };
}

/**
 * 执行阶段的权限由项目配置决定：是否允许 Bash、是否允许联网。
 * 不再启用 OS 沙箱；文件工具仍由 path guard + CLI 工作目录限制，
 * Bash 的网络边界由 PreToolUse 钩子做尽力而为的拦截。
 */
export function buildExecuteOptions(ctx: ExecutePolicyContext): Options {
  const allowBash = ctx.allowBash !== false;
  const allowNetwork = ctx.allowNetwork !== false;
  const tools = [
    "Read",
    "Edit",
    "Write",
    "Grep",
    "Glob",
    ...(allowBash ? ["Bash"] : []),
  ];

  return {
    cwd: ctx.cwd,
    permissionMode: "default",
    tools,
    allowedTools: tools,
    disallowedTools: allowBash ? [] : ["Bash"],
    settingSources: [...SETTING_SOURCES],
    hooks: buildGuardHooks(ctx.cwd, {
      allowNetwork,
    }) as unknown as Options["hooks"],
    maxTurns: 40,
    maxBudgetUsd: 2,
    settings: {
      permissions: {
        blockReadsOutsideWorkingDirectories: true,
        blockWritesOutsideWorkingDirectories: true,
        deny: ["Bash(git push *)", "Bash(git remote *)"],
      },
    } as unknown as Options["settings"],
  };
}
