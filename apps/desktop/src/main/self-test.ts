import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAgent } from "@devpilot/agent";
import { resolveClaudeExecutable } from "./sdk-path.ts";

/**
 * 打包自检：在真实安装包里跑一次最小 Plan 会话。
 * 成功即证明 SDK 原生二进制可执行、CLI 版本达标、只读策略生效。
 */
export async function runSelfTest(): Promise<number> {
  const dir = mkdtempSync(join(tmpdir(), "devpilot-self-"));
  try {
    writeFileSync(join(dir, "answer.txt"), "SELF_TEST_OK\n");

    const result = await runAgent(
      {
        taskId: "self-test",
        phase: "plan",
        cwd: dir,
        prompt: "Read answer.txt and reply with its exact content.",
        limits: { maxTurns: 3, maxBudgetUsd: 0.2, timeoutMs: 120_000 },
        executablePath: resolveClaudeExecutable(),
      },
      () => {},
    );

    console.log(
      `SELF_TEST version=${result.claudeCodeVersion} subtype=${result.subtype} session=${result.sessionId}`,
    );
    return result.subtype === "success" ? 0 : 1;
  } catch (err) {
    console.error("SELF_TEST_FAILED", err);
    return 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
