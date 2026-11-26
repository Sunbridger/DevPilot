import { execFileSync } from "node:child_process";

/** NUL 分隔的 env 输出；空段与无等号的行直接忽略 */
export function parseEnvOutput(raw: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const entry of raw.split("\0")) {
    const index = entry.indexOf("=");
    if (index > 0) env[entry.slice(0, index)] = entry.slice(index + 1);
  }
  return env;
}

/**
 * 打包后的 Electron 只有最小 PATH，找不到 node/pnpm/git。
 * 从登录 shell 取一份环境再注入 Worker。
 * 失败时退回 process.env，不阻塞启动。
 */
export function loginShellEnv(): Record<string, string> {
  const shell = process.env.SHELL ?? "/bin/zsh";
  const attempts: Array<[string, boolean]> = [
    ["env -0", true],
    ["env", false],
  ];

  for (const [command, nulSeparated] of attempts) {
    try {
      const out = execFileSync(shell, ["-ilc", command], {
        encoding: "utf8",
        timeout: 3000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const env = nulSeparated
        ? parseEnvOutput(out)
        : parseEnvOutput(out.replace(/\n/g, "\0"));
      if (env.PATH) return env;
    } catch {
      /* try next form */
    }
  }
  return {};
}
