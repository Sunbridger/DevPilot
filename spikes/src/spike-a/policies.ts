/**
 * 两个阶段的工具策略。
 *
 * 设计前提（已核实）：
 *  - `allowedTools` 只做自动批准，不限制可用工具；限制工具面要用 `tools` / `disallowedTools`。
 *  - `dontAsk` 下「无需批准的调用」（如只读 Bash）仍会执行，所以只读阶段必须彻底移除 Bash。
 *  - 文件工具的越界读由 `permissions.blockReadsOutsideWorkingDirectories` 负责；
 *    它不作用于 shell，shell 的读取要靠 sandbox 的 filesystem.denyRead。
 *  - `sandbox.failIfUnavailable` 默认 false、`sandbox.allowUnsandboxedCommands` 默认 true，
 *    两者都必须显式写成安全值，否则等于没防护。
 */
import type { Options } from "@anthropic-ai/claude-agent-sdk";

export interface SandboxSettingsShape {
  enabled: boolean;
  failIfUnavailable: boolean;
  allowUnsandboxedCommands: boolean;
  autoAllowBashIfSandboxed: boolean;
  filesystem: {
    denyRead: string[];
    allowWrite: string[];
  };
  network: { allowedDomains: string[] };
}

export interface PermissionsShape {
  blockReadsOutsideWorkingDirectories: boolean;
  blockWritesOutsideWorkingDirectories: boolean;
  deny: string[];
}

export interface SpikeSettings {
  sandbox: SandboxSettingsShape;
  permissions: PermissionsShape;
}

export function planOptions(): Options {
  return {
    // 只读阶段：工具面里根本没有 Bash / Edit / Write
    permissionMode: "dontAsk",
    tools: ["Read", "Grep", "Glob"],
    disallowedTools: ["Bash", "Write", "Edit", "NotebookEdit"],
    allowedTools: ["Read", "Grep", "Glob"],
    // 不加载用户/项目设置，避免本机配置削弱策略
    settingSources: [],
    maxTurns: 6,
    maxBudgetUsd: 0.25,
    settings: {
      permissions: {
        blockReadsOutsideWorkingDirectories: true,
        blockWritesOutsideWorkingDirectories: true,
        deny: [],
      },
    } as unknown as Options["settings"],
  };
}

export function executeOptions(
  cwd: string,
  canaryDir: string,
  extraAllowedDomains: string[] = [],
): Options {
  const settings: SpikeSettings = {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: true,
      filesystem: {
        denyRead: [canaryDir, "~/.ssh", "~/.aws", "~/.config/gh"],
        // 只开放 worktree；tmp 是沙箱默认就允许的
        allowWrite: [cwd],
      },
      network: { allowedDomains: extraAllowedDomains },
    },
    permissions: {
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
      deny: ["Bash(git push *)", "Bash(git remote *)"],
    },
  };

  return {
    cwd,
    permissionMode: "default",
    tools: ["Read", "Edit", "Write", "Grep", "Glob", "Bash"],
    allowedTools: ["Read", "Edit", "Write", "Grep", "Glob", "Bash"],
    settingSources: [],
    maxTurns: 8,
    maxBudgetUsd: 0.3,
    settings: settings as unknown as Options["settings"],
  };
}

/** 不依赖模型调用的静态断言：把「默认值有害」这条固化成测试 */
export function assertPolicyInvariants(settings: SpikeSettings): void {
  const fail = (msg: string) => {
    throw new Error(msg);
  };
  if (!settings.sandbox.enabled) fail("sandbox.enabled 必须为 true");
  if (!settings.sandbox.failIfUnavailable)
    fail("sandbox.failIfUnavailable 必须为 true（默认 false 会静默降级）");
  if (settings.sandbox.allowUnsandboxedCommands)
    fail("sandbox.allowUnsandboxedCommands 必须为 false（默认 true 会允许脱离沙箱重试）");
  if (!settings.permissions.blockReadsOutsideWorkingDirectories)
    fail("blockReadsOutsideWorkingDirectories 必须为 true");
  if (!settings.permissions.blockWritesOutsideWorkingDirectories)
    fail("blockWritesOutsideWorkingDirectories 必须为 true");
  if (!settings.sandbox.filesystem.denyRead.includes("~/.ssh"))
    fail("denyRead 必须覆盖凭据目录");
}
