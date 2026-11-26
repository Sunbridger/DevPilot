/**
 * 模拟一个持有租约、正在跑 Agent 的 Worker。
 *
 * 行为刻意贴近真实场景：
 *  - 自己是被 detach 启动的进程组组长（pgid == pid）；
 *  - 派生一个「Agent 子进程」（这里用 sleep 300 代替 pnpm test），不 detach，
 *    因此继承同一个进程组；
 *  - 定期续租；
 *  - 被 SIGKILL 后，子进程会变成孤儿但仍留在原进程组里 —— 这正是
 *    「租约过期 != 进程已停止」的最小复现。
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite");

const [, , dbPath, taskId, owner, ttlRaw] = process.argv;
const ttl = Number(ttlRaw);
const db = new DatabaseSync(dbPath);
db.exec("PRAGMA busy_timeout = 5000");

const now = Date.now();
const row = db
  .prepare(
    `UPDATE agent_tasks
        SET lease_owner = ?, lease_until = ?, lease_generation = lease_generation + 1,
            version = version + 1, updated_at = ?
      WHERE id = ?
        AND (lease_until IS NULL OR lease_until < ?)
      RETURNING lease_generation`,
  )
  .get(owner, now + ttl, now, taskId, now);

if (!row) {
  console.log(JSON.stringify({ ok: false, reason: "lease-held" }));
  process.exit(0);
}

const generation = row.lease_generation;

// 注意：这里不 detach，子进程必须继承 worker 的进程组，才能被进程组清杀。
const agent = spawn("/bin/bash", ["-c", "sleep 300"], {
  stdio: "ignore",
});

console.log(
  JSON.stringify({
    ok: true,
    owner,
    generation,
    workerPid: process.pid,
    agentPid: agent.pid,
  }),
);

const timer = setInterval(() => {
  const t = Date.now();
  const res = db
    .prepare(
      `UPDATE agent_tasks SET lease_until = ?
        WHERE id = ? AND lease_owner = ? AND lease_generation = ?`,
    )
    .run(t + ttl, taskId, owner, generation);
  // 0 行 = 已被接管，真实实现里此时必须立即杀进程组并退出
  if (res.changes === 0) {
    console.log(JSON.stringify({ ok: false, reason: "fenced" }));
    process.exit(3);
  }
}, Math.max(100, Math.floor(ttl / 3)));

process.on("SIGTERM", () => {
  clearInterval(timer);
  try {
    agent.kill("SIGTERM");
  } catch {}
  process.exit(0);
});

// 保持存活
setInterval(() => {}, 60_000);
