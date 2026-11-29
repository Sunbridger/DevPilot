import { assertInsideAnyRoot } from "./path.ts";
import { isReadOnlyGitCommand } from "./git.ts";

export type GuardDecision =
  | { decision: "allow" }
  | { decision: "deny"; reason: string };

const FILE_TOOLS = new Set([
  "Read",
  "Edit",
  "Write",
  "NotebookEdit",
  "Grep",
  "Glob",
]);

export interface ToolCall {
  toolName: string;
  toolInput: Record<string, unknown>;
  cwd: string;
}

export interface GuardOptions {
  /** false 时尽力拦截常见联网命令；无沙箱后无法做到 OS 级强制 */
  allowNetwork?: boolean;
  /** 额外允许读取的根目录（如错题本投影目录）；仍不允许写入 */
  allowedRoots?: string[];
}

const NETWORK_PATTERNS = [
  /^\s*(?:[^\s/]*\/)?(curl|wget|nc|netcat|ssh|scp|sftp|rsync|ftp|telnet|ping|dig|nslookup|gh)\b/i,
  /^\s*(?:[^\s/]*\/)?(npm|pnpm|yarn)\s+(install|ci|add|publish|update|link)\b/i,
  /^\s*(?:[^\s/]*\/)?pip3?\s+install\b/i,
  /^\s*(?:[^\s/]*\/)?(bash|sh|zsh)\s+-c\b/i,
  /^\s*(?:[^\s/]*\/)?git\s+(fetch|pull|push|clone|remote|submodule)\b/i,
];

const SENSITIVE_PATH =
  /(?:~|\$HOME)\/(?:\.ssh|\.aws|\.config\/gh|\.netrc|\.npmrc)\b/;

/** Agent 不需要启动 GUI/终端；拦截 open/osascript，避免弹出 Terminal/Finder/浏览器。 */
const GUI_LAUNCH = /^\s*(?:open|osascript|osacompile)\b/;

function isNetworkCommand(command: string): boolean {
  return command
    .split(/(?:&&|\|\||;|\||\n)/)
    .map((segment) => segment.trim().replace(/^(?:\w+=\S+\s+)+/, ""))
    .some((segment) => NETWORK_PATTERNS.some((pattern) => pattern.test(segment)));
}

/**
 * PreToolUse 的唯一判定入口。hooks 属于可信代码；
 * 这里只做判定，不执行任何外部命令。
 */
export async function evaluateToolCall(
  call: ToolCall,
  options: GuardOptions = {},
): Promise<GuardDecision> {
  if (call.toolName === "Bash") {
    const command = String(call.toolInput.command ?? "");
    if (/^\s*(?:\S*\/)?git\b/.test(command)) {
      return isReadOnlyGitCommand(command)
        ? { decision: "allow" }
        : { decision: "deny", reason: "git command is not read-only" };
    }
    if (GUI_LAUNCH.test(command)) {
      return {
        decision: "deny",
        reason: "GUI/terminal launch commands are blocked",
      };
    }
    if (SENSITIVE_PATH.test(command)) {
      return {
        decision: "deny",
        reason: "credential paths are blocked",
      };
    }
    if (options.allowNetwork === false && isNetworkCommand(command)) {
      return {
        decision: "deny",
        reason: "network access is disabled for this project",
      };
    }
    return { decision: "allow" };
  }

  if (FILE_TOOLS.has(call.toolName)) {
    const path = call.toolInput.file_path ?? call.toolInput.path;
    if (typeof path === "string") {
      try {
        await assertInsideAnyRoot(
          [call.cwd, ...(options.allowedRoots ?? [])],
          path,
        );
      } catch {
        return { decision: "deny", reason: "path outside worktree" };
      }
    }
  }

  return { decision: "allow" };
}

/**
 * 返回直接可塞进 SDK Options.hooks 的结构。
 * deny 的优先级高于 allow/ask，且在 bypassPermissions 下依然生效。
 */
export function buildGuardHooks(cwd: string, options: GuardOptions = {}) {
  return {
    PreToolUse: [
      {
        matcher: "*",
        hooks: [
          async (input: {
            tool_name?: string;
            tool_input?: Record<string, unknown>;
          }) => {
            const decision = await evaluateToolCall(
              {
                toolName: input.tool_name ?? "",
                toolInput: input.tool_input ?? {},
                cwd,
              },
              options,
            );
            if (decision.decision === "deny") {
              return {
                hookSpecificOutput: {
                  hookEventName: "PreToolUse",
                  permissionDecision: "deny",
                  permissionDecisionReason: decision.reason,
                },
              };
            }
            return {};
          },
        ],
      },
    ],
  };
}
