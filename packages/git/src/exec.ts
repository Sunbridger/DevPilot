import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type GitEnv = Record<string, string | undefined>;

/**
 * 所有 git 调用都经过这里：强制关闭颜色与路径转义。
 * 全局 color.ui=always 时 `+` 与内容之间会插入 ANSI，任何 diff 解析都会失效。
 */
export async function gitExec(
  cwd: string,
  args: string[],
  env?: GitEnv,
): Promise<string> {
  const { stdout } = await execFileAsync(
    "git",
    ["-c", "color.ui=false", "-c", "core.quotepath=false", ...args],
    {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      maxBuffer: 32 * 1024 * 1024,
      encoding: "utf8",
    },
  );
  return stdout.trimEnd();
}
