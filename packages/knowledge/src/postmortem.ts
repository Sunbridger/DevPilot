export type ReproStrategy = "existing_test" | "new_test" | "manual_steps" | "none";
export type TestOutcome = "fail" | "pass" | "unknown";

/**
 * 只有「修改前同一测试失败、修改后通过」才算根因被验证。
 * 全量测试全绿只能说明没有回归，不能证明根因判断正确。
 */
export function deriveRootCauseConfidence(input: {
  repro: ReproStrategy;
  baseline: TestOutcome;
  after: TestOutcome;
}): "verified" | "suspected" {
  const isTest = input.repro === "existing_test" || input.repro === "new_test";
  return isTest && input.baseline === "fail" && input.after === "pass"
    ? "verified"
    : "suspected";
}

export interface PostmortemPlanVersion {
  version: number;
  status: "pending" | "approved" | "rejected";
  requestedAt: number;
  summaryText: string;
  comment: string | null;
}

export interface PostmortemRun {
  attempt: number;
  exitCode: number;
  output: string;
  durationMs: number;
}

export interface PostmortemFacts {
  taskId: string;
  projectId: string;
  issueId: string;
  generatedAt: number;
  issue: {
    title: string;
    descriptionMd: string;
    sourceUrl: string | null;
    stackText: string;
  };
  plans: PostmortemPlanVersion[];
  finalPlan: {
    summary?: string;
    rootCause?: { statement?: string };
    steps?: Array<{ order: number; description: string }>;
  } | null;
  patch: { patch: string; stat: string } | null;
  baseline: PostmortemRun | null;
  verify: PostmortemRun | null;
  failedAttempts: PostmortemRun[];
  attempts: number;
}

export interface PostmortemAnalysis {
  title: string;
  summary: string;
  rootCause: string;
  finalSolution: string;
  lessons: string[];
  wrongApproaches?: Array<{
    version: number;
    approach: string;
    whyRejected: string;
  }>;
  codeChanges?: Array<{ path: string; change: string; reason: string }>;
  verification?: string;
}

export const PostmortemAnalysisSchema = {
  type: "object",
  properties: {
    title: { type: "string", maxLength: 60 },
    summary: { type: "string", maxLength: 120 },
    rootCause: { type: "string" },
    finalSolution: { type: "string" },
    lessons: {
      type: "array",
      items: { type: "string" },
      minItems: 1,
      maxItems: 4,
    },
    wrongApproaches: {
      type: "array",
      items: {
        type: "object",
        properties: {
          version: { type: "number" },
          approach: { type: "string" },
          whyRejected: { type: "string" },
        },
        required: ["version", "approach", "whyRejected"],
      },
    },
    codeChanges: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          change: { type: "string" },
          reason: { type: "string" },
        },
        required: ["path", "change", "reason"],
      },
    },
    verification: { type: "string" },
  },
  required: ["title", "summary", "rootCause", "finalSolution", "lessons"],
  additionalProperties: false,
} as const;

const PATCH_LIMIT = 40_000;

export function tagsFromDiffStat(stat: string): string[] {
  const tags: string[] = [];
  for (const line of stat.split("\n")) {
    const match = /^\s*(.+?)\s+\|\s+/.exec(line);
    if (!match) continue;
    const path = match[1]!.trim();
    if (!path || /files? changed/.test(path)) continue;
    if (!tags.includes(path)) tags.push(path);
  }
  return tags;
}

export function deriveConfidenceFromExits(
  baselineExitCode: number | null,
  afterExitCode: number,
): "verified" | "suspected" {
  return baselineExitCode !== null &&
    baselineExitCode !== 0 &&
    afterExitCode === 0
    ? "verified"
    : "suspected";
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function compactText(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export function parsePostmortemAnalysis(
  structured: unknown,
  facts: PostmortemFacts,
): { ok: true; value: PostmortemAnalysis } | { ok: false; error: string } {
  if (!structured || typeof structured !== "object") {
    return { ok: false, error: "analysis is not an object" };
  }
  const raw = structured as Record<string, unknown>;
  if (
    !isText(raw.title) ||
    !isText(raw.summary) ||
    !isText(raw.rootCause) ||
    !isText(raw.finalSolution)
  ) {
    return { ok: false, error: "missing required text fields" };
  }
  const lessons = stringArray(raw.lessons).filter((item) => item.trim().length > 0);
  if (lessons.length === 0 || lessons.length > 4) {
    return { ok: false, error: "lessons must contain 1-4 items" };
  }

  const knownVersions = new Set(
    facts.plans
      .filter((plan) => plan.status === "rejected")
      .map((plan) => plan.version),
  );
  const wrongApproaches = Array.isArray(raw.wrongApproaches)
    ? raw.wrongApproaches
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object",
        )
        .filter(
          (item) =>
            typeof item.version === "number" &&
            knownVersions.has(item.version) &&
            isText(item.approach) &&
            isText(item.whyRejected),
        )
        .map((item) => ({
          version: Number(item.version),
          approach: String(item.approach),
          whyRejected: String(item.whyRejected),
        }))
    : undefined;

  const knownFiles = new Set(tagsFromDiffStat(facts.patch?.stat ?? ""));
  const codeChanges = Array.isArray(raw.codeChanges)
    ? raw.codeChanges
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object",
        )
        .filter(
          (item) =>
            isText(item.path) &&
            knownFiles.has(item.path) &&
            isText(item.change) &&
            isText(item.reason),
        )
        .map((item) => ({
          path: String(item.path),
          change: String(item.change),
          reason: String(item.reason),
        }))
    : undefined;

  return {
    ok: true,
    value: {
      title: compactText(raw.title, 60),
      summary: compactText(raw.summary, 120),
      rootCause: raw.rootCause,
      finalSolution: raw.finalSolution,
      lessons,
      ...(wrongApproaches ? { wrongApproaches } : {}),
      ...(codeChanges ? { codeChanges } : {}),
      ...(isText(raw.verification) ? { verification: raw.verification } : {}),
    },
  };
}

export function buildPostmortemPrompt(
  facts: PostmortemFacts,
  opts: { worktreeMissing?: boolean } = {},
): string {
  return [
    "你是 DevPilot 的复盘总结器。你只能依据下面的事实包写作。",
    "事实包（代码从数据库原样拼装）：",
    JSON.stringify(facts, null, 2),
    "要求：",
    "- 输出严格符合给定 JSON schema。",
    "- rootCause、finalSolution 必须与事实包中的最终方案和 diff 一致。",
    "- wrongApproaches 只能来自 status 为 rejected 的方案记录，version 必须对应；没有驳回记录就不要输出。",
    "- codeChanges.path 只能来自 diff stat 中的文件。",
    "- 不得编造事实包中没有的文件、命令、测试结果；不确定就写「未验证」。",
    "- lessons 输出 1-4 条具体、可复用的经验，不要泛泛而谈。",
    "- summary 不超过 120 字，用于错题本列表。",
    ...(opts.worktreeMissing
      ? [
          "- 当前工作区可能已不含本次改动，代码上下文仅供参考；以事实包中的 diff 为最终依据。",
        ]
      : []),
  ].join("\n");
}

function formatTime(ts: number): string {
  return new Date(ts).toISOString().slice(0, 16).replace("T", " ");
}

function fence(text: string, language = ""): string {
  return `\`\`\`${language}\n${text}\n\`\`\``;
}

export function renderPostmortemMd(
  facts: PostmortemFacts,
  analysis: PostmortemAnalysis,
): string {
  const lines: string[] = [];
  const push = (line = "") => lines.push(line);
  const confidence = deriveConfidenceFromExits(
    facts.baseline?.exitCode ?? null,
    facts.verify?.exitCode ?? 1,
  );

  push(`# 修复复盘：${analysis.title}`);
  push(
    `> 来源 issue · 任务 ${facts.taskId.slice(0, 8)} · ${formatTime(facts.generatedAt)}`,
  );
  push();
  push("## 问题");
  push(facts.issue.descriptionMd.trim() || "（无描述）");
  if (facts.issue.stackText.trim()) {
    push();
    push(facts.issue.stackText.trim());
  }
  push();
  push("## 根因");
  push(analysis.rootCause);
  push(
    `置信度：${confidence === "verified" ? "已验证" : "推测"}（baseline exit ${facts.baseline?.exitCode ?? "—"} → after exit ${facts.verify?.exitCode ?? "—"}）`,
  );
  push();
  push("## 错误方案与失败尝试");

  const rejected = facts.plans.filter((plan) => plan.status === "rejected");
  for (const plan of rejected) {
    push(
      `### 方案 v${plan.version}（已驳回 · ${formatTime(plan.requestedAt)}）`,
    );
    push(plan.summaryText || "（无摘要）");
    push(`驳回理由：${plan.comment?.trim() || "（无）"}`);
    push();
  }
  for (const run of facts.failedAttempts) {
    push(`### 自测失败（attempt ${run.attempt}）`);
    push(`exit ${run.exitCode}`);
    if (run.output.trim()) push(fence(run.output.trim()));
    push();
  }
  if (analysis.wrongApproaches?.length) {
    push("### 方案分析");
    for (const item of analysis.wrongApproaches) {
      push(`- v${item.version}：${item.approach} — ${item.whyRejected}`);
    }
    push();
  }
  if (rejected.length === 0 && facts.failedAttempts.length === 0 &&
    !analysis.wrongApproaches?.length) {
    push("（没有驳回或失败记录）");
    push();
  }

  push("## 最终方案");
  if (facts.finalPlan?.summary?.trim()) push(facts.finalPlan.summary.trim());
  for (const step of facts.finalPlan?.steps ?? []) {
    push(`${step.order}. ${step.description}`);
  }
  push(analysis.finalSolution);
  push();

  push("## 代码改动");
  if (facts.patch) {
    push(facts.patch.stat.trim() || "（无 stat）");
    if (analysis.codeChanges?.length) {
      push();
      push("### 改动说明");
      for (const item of analysis.codeChanges) {
        push(`- ${item.path}：${item.change}（${item.reason}）`);
      }
    }
    push();
    const truncated = facts.patch.patch.length > PATCH_LIMIT;
    const shown = truncated
      ? `${facts.patch.patch.slice(0, PATCH_LIMIT)}\n…（patch 已截断）`
      : facts.patch.patch;
    push("<details><summary>完整 patch</summary>");
    push();
    push(fence(shown, "diff"));
    push();
    push("</details>");
  } else {
    push("（无改动）");
  }
  push();

  push("## 自测结果");
  push(`- 修改前：exit ${facts.baseline?.exitCode ?? "—"}`);
  push(`- 修改后：exit ${facts.verify?.exitCode ?? "—"}`);
  if (analysis.verification) push(analysis.verification);
  push();

  push("## 可复用经验");
  for (const lesson of analysis.lessons) push(`- ${lesson}`);
  push();

  push("## 关联");
  push(`- Issue：${facts.issue.sourceUrl ?? "（无链接）"}`);
  push(`- 任务：${facts.taskId}`);
  const files = tagsFromDiffStat(facts.patch?.stat ?? "");
  push(`- 改动文件：${files.length ? files.join("、") : "（无）"}`);

  return lines.join("\n") + "\n";
}

export interface PostmortemInput {
  issue: { title: string; descriptionMd?: string; sourceUrl?: string };
  plan: {
    summary: string;
    rootCause: { statement: string; confidence: string };
    steps?: Array<{ order: number; description: string }>;
  } | null;
  patch: { patch: string; stat: string } | null;
  verify: {
    verdict: string;
    baseline: { exitCode: number; failing: string[] };
    after: { exitCode: number; failing: string[] };
  } | null;
  attempts: number;
}

export function buildPostmortem(input: PostmortemInput): string {
  const lines: string[] = [];
  const push = (line = "") => lines.push(line);

  push(`# 故障复盘：${input.issue.title}`);
  push();
  push("## 问题描述");
  push(input.issue.descriptionMd?.trim() || "（无描述）");
  push();
  push("## 故障现象");
  push(`由 Issue 触发，共执行 ${input.attempts} 轮修复尝试。`);
  push();
  push("## 根因分析");
  if (input.plan) {
    push(`${input.plan.rootCause.statement}（模型置信度：${input.plan.rootCause.confidence}）`);
  } else {
    push("（未生成计划，根因未知）");
  }
  push();
  push("## 代码定位");
  if (input.plan?.steps?.length) {
    for (const step of input.plan.steps) push(`- ${step.description}`);
  } else {
    push("（无）");
  }
  push();
  push("## 修复方案");
  push(input.plan?.summary ?? "（无）");
  push();
  push("## 修改文件");
  push(input.patch?.stat?.trim() || "（无改动）");
  push();
  push("## 验证结果");
  if (input.verify) {
    push(`verdict: ${input.verify.verdict}`);
    push(`- 修改前：exit ${input.verify.baseline.exitCode}，失败用例 ${input.verify.baseline.failing.length} 个`);
    push(`- 修改后：exit ${input.verify.after.exitCode}，失败用例 ${input.verify.after.failing.length} 个`);
  } else {
    push("没有可用的验证结果");
  }
  push();
  push("## 可复用经验");
  push(input.plan ? "（待人工补充）" : "（待人工补充）");
  push();
  push("## 关联 Issue");
  push(input.issue.sourceUrl ?? "（无链接）");
  push();
  push("## Git Commit");
  push("（未提交；改动留在 worktree 等待人工审查）");

  return lines.join("\n") + "\n";
}
