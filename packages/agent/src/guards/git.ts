/**
 * git 子命令白名单。
 *
 * 为什么需要：Spike A11 实测，沙箱为了让 worktree 里的 git 能更新索引与 refs，
 * 会主动放行主仓库的共享 .git —— 因此 `git branch` 也能成功改写用户的 refs。
 * 这条边界只能由 PreToolUse 守住。
 *
 * 这里是保守的字符串层防线，不是 shell 解析器：任何多命令、配置注入、
 * 子命令后的危险选项一律拒绝。真正的隔离仍靠 sandbox。
 */

const READ_ONLY = new Set([
  "status",
  "diff",
  "log",
  "show",
  "blame",
  "grep",
  "rev-parse",
  "ls-files",
  "ls-tree",
  "describe",
  "shortlog",
]);

/** 单个 & 也必须算：`git status & git branch evil` 是后台执行两条命令 */
const SHELL_OPERATORS = /(&&|\|\||;|\||\$\(|`|>|<|&|\n|\r)/;

/** -c 只允许这几个无副作用的键，杜绝 diff.external / core.fsmonitor 之类 */
const SAFE_CONFIG_KEYS = new Set([
  "color.ui",
  "core.quotepath",
  "core.pager",
  "log.date",
  "diff.noprefix",
]);

const DANGEROUS_OPTION =
  /^--(output|ext-diff|open-files-in-pager|exec-path|upload-pack|receive-pack|config-env|pager)(=|$)/;

function tokenize(command: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|([^\s]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(command)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return tokens;
}

function isSafeConfigAssignment(value: string): boolean {
  const key = value.split("=")[0]?.replace(/^["']|["']$/g, "") ?? "";
  return SAFE_CONFIG_KEYS.has(key);
}

export function isReadOnlyGitCommand(command: string): boolean {
  if (SHELL_OPERATORS.test(command)) return false;

  const argv = tokenize(command);
  if (argv.length === 0) return false;
  if (argv[0].split("/").pop() !== "git") return false;

  let i = 1;
  while (i < argv.length) {
    const arg = argv[i];

    if (arg === "-C") {
      // 只允许 `-C .`：跳到别的目录会让后续路径判断失去意义
      if (argv[i + 1] !== ".") return false;
      i += 2;
      continue;
    }
    if (arg === "-c") {
      if (!isSafeConfigAssignment(argv[i + 1] ?? "")) return false;
      i += 2;
      continue;
    }
    if (arg.startsWith("--git-dir") || arg.startsWith("--work-tree")) return false;
    if (arg === "--no-pager" || arg === "--paginate" || arg === "-p") {
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) return false;

    if (!READ_ONLY.has(arg)) return false;
    for (const rest of argv.slice(i + 1)) {
      if (DANGEROUS_OPTION.test(rest)) return false;
    }
    return true;
  }

  return false;
}
