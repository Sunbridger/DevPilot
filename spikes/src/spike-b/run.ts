/**
 * Spike B：Task Lease + Fencing Token + 崩溃恢复 + 基线采集。
 *
 * 不需要 API Key，全部是本地可复现的实验。
 *
 * 覆盖：
 *   B1 并发取租约只成功一个
 *   B2 租约过期后可被接管，generation 递增
 *   B3 旧代次的写入被拒绝（task 与 step 两处）
 *   B4 Worker 被 SIGKILL 后，其子进程仍存活 —— 租约过期 != 进程停止
 *   B5 步骤 running 中途崩溃 → abandoned → 对账复用，不重复建 worktree
 *   B6 input_hash 变化 → 不复用旧 done 结果
 *   B7 基线 tree 采集不改变真实 Index
 *   B8 进程组清杀后无孤儿进程
 *   B9 基线产物不进入 Agent patch
 */
import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import {
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";

import { createTask, openDb } from "./db.ts";
import type { Db } from "./db.ts";
import {
  abandonStaleRuns,
  acquireLease,
  completeStep,
  fencedTaskUpdate,
  findReusableRun,
  findRunning,
  startStep,
} from "./lease.ts";
import {
  isGroupAlive,
  killGroup,
  pgrepGroup,
  sleep,
  waitGroupGone,
} from "./process-group.ts";
import { ensureFixture } from "./fixture.ts";
import {
  captureWorktreeTree,
  collectPatch,
  git,
  indexIsClean,
} from "./git-baseline.ts";

interface Check {
  id: string;
  title: string;
  pass: boolean;
  detail: string;
}

const checks: Check[] = [];

async function check(
  id: string,
  title: string,
  fn: () => Promise<string> | string,
): Promise<void> {
  try {
    const detail = await fn();
    checks.push({ id, title, pass: true, detail });
  } catch (err) {
    checks.push({
      id,
      title,
      pass: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function readFirstJsonLine(stream: Readable, timeoutMs = 8000): Promise<any> {
  return new Promise((resolve, reject) => {
    let buf = "";
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error("worker handshake timeout"));
    }, timeoutMs);
    stream.on("data", (chunk: Buffer) => {
      if (done) return;
      buf += chunk.toString("utf8");
      const idx = buf.indexOf("\n");
      if (idx === -1) return;
      done = true;
      clearTimeout(timer);
      try {
        resolve(JSON.parse(buf.slice(0, idx)));
      } catch (err) {
        reject(err);
      }
    });
    stream.on("error", (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function b1_b2_b3(db: Db): Promise<void> {
  await check("B1", "并发取租约只有一个成功", () => {
    createTask(db, "t-b1");
    const a = acquireLease(db, "t-b1", "W-A", 5000);
    assert(a, "A 应当取到租约");
    assert(a.generation === 1, `首个 generation 应为 1，实际 ${a.generation}`);
    const b = acquireLease(db, "t-b1", "W-B", 5000);
    assert(b === null, "B 不应取到仍有效的租约");
    return `A=gen${a.generation}, B=denied`;
  });

  await check("B2", "租约过期后可接管且代次递增", () => {
    db.prepare("UPDATE agent_tasks SET lease_until = ? WHERE id = ?").run(
      Date.now() - 1,
      "t-b1",
    );
    const b = acquireLease(db, "t-b1", "W-B", 5000);
    assert(b, "过期后应当可以接管");
    assert(b.generation === 2, `接管后 generation 应为 2，实际 ${b.generation}`);
    return `接管成功 gen=${b.generation}`;
  });

  await check("B3", "旧代次写入被围栏拒绝", () => {
    const stale = { owner: "W-A", generation: 1, until: 0 };
    const staleWrites = fencedTaskUpdate(db, "t-b1", stale, {
      status: "VERIFYING",
    });
    assert(staleWrites === 0, `旧代次写入应 0 行，实际 ${staleWrites}`);

    const current = { owner: "W-B", generation: 2, until: Date.now() + 5000 };
    const freshWrites = fencedTaskUpdate(db, "t-b1", current, {
      step: "RUN_TESTS",
    });
    assert(freshWrites === 1, `当前代次写入应 1 行，实际 ${freshWrites}`);
    return "stale=0, current=1";
  });

  await check("B3b", "步骤写入同样受围栏保护", () => {
    createTask(db, "t-b3b");
    const l1 = acquireLease(db, "t-b3b", "W-A", 5000);
    assert(l1, "取租约失败");
    const runId = startStep(db, "t-b3b", "RUN_TESTS", "hash-1", l1);
    assert(runId, "startStep 失败");

    db.prepare("UPDATE agent_tasks SET lease_until = 0 WHERE id = ?").run(
      "t-b3b",
    );
    const l2 = acquireLease(db, "t-b3b", "W-B", 5000);
    assert(l2 && l2.generation === 2, "接管失败");
    abandonStaleRuns(db, "t-b3b", l2);

    const staleComplete = completeStep(db, runId, "t-b3b", l1, "{}");
    assert(!staleComplete, "旧代次不应能完成步骤");

    const run2 = startStep(db, "t-b3b", "RUN_TESTS", "hash-1", l2);
    assert(run2, "新代次应当能开新 attempt");
    assert(completeStep(db, run2, "t-b3b", l2, '{"ok":true}'), "新代次应能完成");
    return "旧代次 complete=0，新代次 attempt 成功";
  });
}

async function b4_crashAndTakeover(db: Db, dbPath: string) {
  const ttl = 1500;
  const workerPath = fileURLToPath(
    new URL("./child-worker.mjs", import.meta.url),
  );
  let pgid = 0;

  await check("B4", "Worker 被 SIGKILL 后其子进程仍存活", async () => {
    createTask(db, "t-b4");
    const child = spawn(
      process.execPath,
      [workerPath, dbPath, "t-b4", "W-A", String(ttl)],
      { detached: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    assert(child.pid, "worker 未拿到 pid");
    pgid = child.pid;

    const info = await readFirstJsonLine(child.stdout!);
    assert(info.ok, `worker 未取到租约: ${JSON.stringify(info)}`);
    assert(info.workerPid === pgid, "worker 不是进程组组长");
    assert(info.generation === 1, `generation 应为 1，实际 ${info.generation}`);

    db.prepare(
      `INSERT INTO execution_processes
         (task_id, worker_id, lease_generation, pid, process_group_id, started_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run("t-b4", "W-A", info.generation, pgid, pgid, Date.now());

    // 模拟崩溃：只杀 worker 本身，不杀进程组
    child.kill("SIGKILL");
    await once(child, "exit");

    const orphanAlive = isGroupAlive(pgid);
    assert(
      orphanAlive,
      "旧 Worker 的子进程不应随之消失（否则本用例失去意义）",
    );
    const members = pgrepGroup(pgid);
    assert(members.length > 0, "进程组内应仍有成员");
    return `pgid=${pgid} 崩溃后仍有 ${members.length} 个进程存活`;
  });

  await check("B5", "接管后旧代次被围栏，且进程组可清杀", async () => {
    assert(pgid > 0, "B4 未成功，无法继续");
    await sleep(ttl + 400);

    const lease = acquireLease(db, "t-b4", "W-B", ttl);
    assert(lease, "过期后接管失败");
    assert(lease.generation === 2, `接管后应为 gen2，实际 ${lease.generation}`);

    const stale = fencedTaskUpdate(
      db,
      "t-b4",
      { owner: "W-A", generation: 1, until: 0 },
      { status: "VERIFYING" },
    );
    assert(stale === 0, "旧 Worker 的写入必须被拒绝");

    killGroup(pgid, "SIGKILL");
    const gone = await waitGroupGone(pgid);
    assert(gone, `进程组 ${pgid} 仍有残留: ${pgrepGroup(pgid).join(",")}`);

    db.prepare(
      "UPDATE execution_processes SET stopped_at = ? WHERE task_id = ?",
    ).run(Date.now(), "t-b4");
    return "gen2 接管；旧写入 0 行；进程组已清空";
  });
}

async function b6_stepRecovery(db: Db, root: string) {
  await check("B6", "running 崩溃后 abandoned 并按现场复用", () => {
    const wt = join(root, "wt-b6");
    rmSync(wt, { recursive: true, force: true });
    mkdirSync(wt, { recursive: true });
    const marker = join(wt, ".devpilot-worktree");
    writeFileSync(marker, "ok\n");

    createTask(db, "t-b6");
    const l1 = acquireLease(db, "t-b6", "W-A", 5000);
    assert(l1, "取租约失败");
    const runId = startStep(db, "t-b6", "CREATE_WORKTREE", "h1", l1);
    assert(runId, "startStep 失败");

    db.prepare("UPDATE agent_tasks SET lease_until = 0 WHERE id = ?").run(
      "t-b6",
    );
    const l2 = acquireLease(db, "t-b6", "W-B", 5000);
    assert(l2 && l2.generation === 2, "接管失败");
    const abandoned = abandonStaleRuns(db, "t-b6", l2);
    assert(abandoned === 1, `应作废 1 条 running，实际 ${abandoned}`);
    assert(
      findRunning(db, "t-b6", "CREATE_WORKTREE") === null,
      "不应残留 running 记录",
    );

    // 对账：外部世界已经完成 → 直接登记，不重建
    let createCalls = 1; // 崩溃前创建过一次
    const inspection = existsSync(marker) ? "complete" : "absent";
    if (inspection !== "complete") createCalls += 1;
    assert(createCalls === 1, "对账后不应再次创建 worktree");

    const run2 = startStep(db, "t-b6", "CREATE_WORKTREE", "h1", l2);
    assert(run2, "新 attempt 应能启动");
    assert(completeStep(db, run2, "t-b6", l2, '{"reused":true}'), "完成失败");
    const attempts = db
      .prepare(
        "SELECT attempt FROM task_step_runs WHERE task_id = ? AND step = ? ORDER BY attempt",
      )
      .all("t-b6", "CREATE_WORKTREE") as Array<{ attempt: number }>;
    assert(
      attempts.length === 2,
      `应有两个 attempt，实际 ${JSON.stringify(attempts)}`,
    );
    return `abandoned=${abandoned}, inspection=${inspection}, 未重建, attempts=2`;
  });

  await check("B6b", "同一步骤不能有两个 running（部分唯一索引）", () => {
    createTask(db, "t-b6b");
    const l = acquireLease(db, "t-b6b", "W-A", 5000);
    assert(l, "取租约失败");
    const first = startStep(db, "t-b6b", "RUN_TESTS", "h1", l);
    const second = startStep(db, "t-b6b", "RUN_TESTS", "h1", l);
    assert(first, "第一次应成功");
    assert(second === null, "第二次应被唯一索引拒绝");
    return "第二次插入被拒绝";
  });

  await check("B7", "input_hash 变化时不复用旧结果", () => {
    createTask(db, "t-b7");
    const l = acquireLease(db, "t-b7", "W-A", 5000);
    assert(l, "取租约失败");
    const runId = startStep(db, "t-b7", "RUN_TESTS", "hash-A", l);
    assert(runId, "startStep 失败");
    assert(completeStep(db, runId, "t-b7", l, '{"tests":"pass"}'), "完成失败");

    assert(
      findReusableRun(db, "t-b7", "RUN_TESTS", "hash-A") !== null,
      "相同输入应可复用",
    );
    assert(
      findReusableRun(db, "t-b7", "RUN_TESTS", "hash-B") === null,
      "不同输入不应复用",
    );

    const run2 = startStep(db, "t-b7", "RUN_TESTS", "hash-B", l);
    assert(run2, "新输入应开新 attempt");
    const row = db
      .prepare("SELECT attempt FROM task_step_runs WHERE id = ?")
      .get(run2) as { attempt: number };
    assert(row.attempt === 2, `attempt 应为 2，实际 ${row.attempt}`);
    return "hash-A 复用，hash-B 新建 attempt=2";
  });
}

async function b8_baseline(root: string) {
  await check("B8", "基线采集不触碰真实 Index", () => {
    const repoDir = join(root, "fixture-repo");
    rmSync(repoDir, { recursive: true, force: true });
    const repo = ensureFixture(repoDir);

    writeFileSync(join(repo, "notes.txt"), "baseline-untracked\n");
    mkdirSync(join(repo, "coverage"), { recursive: true });
    writeFileSync(join(repo, "coverage/out.txt"), "artifact\n");

    const before = git(repo, ["status", "--porcelain"]);
    const tree = captureWorktreeTree(repo);
    const after = git(repo, ["status", "--porcelain"]);

    assert(before === after, "采集动作改变了真实工作区状态");
    assert(indexIsClean(repo), "真实 Index 被污染");
    assert(/^[0-9a-f]{40}$/.test(tree), `tree 非法: ${tree}`);
    return `tree=${tree.slice(0, 10)}… index clean`;
  });

  await check("B9", "基线产物不进入 Agent patch", () => {
    const repo = join(root, "fixture-repo");
    const tree = captureWorktreeTree(repo);

    writeFileSync(join(repo, "src/a.txt"), "v2\n");
    writeFileSync(join(repo, "src/b.txt"), "new\n");

    const { patch } = collectPatch(repo, tree);
    assert(patch.includes("b/src/b.txt"), "新增文件应出现在 patch 中");
    assert(patch.includes("+v2"), "修改内容应出现在 patch 中");
    assert(!patch.includes("notes.txt"), "基线里的未跟踪文件不应出现在 patch 中");
    assert(!patch.includes("coverage/out.txt"), "被忽略的产物不应出现在 patch 中");
    assert(indexIsClean(repo), "采集后真实 Index 应保持干净");
    return "仅含 a.txt 修改与 b.txt 新增";
  });
}

async function main(): Promise<void> {
  const root = fileURLToPath(new URL("../../artifacts", import.meta.url));
  mkdirSync(root, { recursive: true });
  const dbPath = join(root, "spike-b.db");
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(dbPath + suffix, { force: true });
  }

  const db = openDb(dbPath);
  try {
    await b1_b2_b3(db);
    await b4_crashAndTakeover(db, dbPath);
    await b6_stepRecovery(db, root);
    await b8_baseline(root);
  } finally {
    db.close();
  }

  console.log("\n=== Spike B: Task Lease / Fencing / Recovery ===\n");
  for (const c of checks) {
    console.log(
      `${c.pass ? "PASS" : "FAIL"}  ${c.id.padEnd(4)} ${c.title}\n      ${c.detail}`,
    );
  }
  const failed = checks.filter((c) => !c.pass);
  console.log(
    `\n${checks.length - failed.length}/${checks.length} passed` +
      (failed.length ? ` — FAILED: ${failed.map((c) => c.id).join(", ")}` : ""),
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
