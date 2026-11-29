export interface ConsolidationSource {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  contentMd: string;
}

export interface TopicDraft {
  title: string;
  summary: string;
  contentMd: string;
  tags: string[];
  sourceIds: string[];
}

export const MemoryTopicsSchema = {
  type: "object",
  properties: {
    topics: {
      type: "array",
      maxItems: 3,
      items: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: 60 },
          summary: { type: "string", maxLength: 120 },
          contentMd: { type: "string", maxLength: 4_000 },
          tags: { type: "array", items: { type: "string" } },
          sourceIds: { type: "array", items: { type: "string" }, minItems: 3 },
        },
        required: ["title", "summary", "contentMd", "tags", "sourceIds"],
      },
    },
  },
  required: ["topics"],
  additionalProperties: false,
} as const;

export function buildConsolidationPrompt(docs: ConsolidationSource[]): string {
  return [
    "你是 DevPilot 的项目记忆整理器。把下面这些原始复盘合并成更通用的主题记忆。",
    "只处理同一模块/同一类根因、且至少 3 篇的组；不足 3 篇不要输出。",
    "每个主题必须包含：适用场景、反复出现的根因、错误做法、有效做法、适用边界、来源。",
    "sourceIds 只能取自输入；正文中的「来源」必须列出至少一个来源标题。",
    "不要编造输入里没有的文件、命令或结果。",
    "最多输出 3 个主题。",
    JSON.stringify(docs, null, 2),
  ].join("\n");
}

function compact(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

export function parseConsolidationOutput(
  structured: unknown,
  sources: Array<Pick<ConsolidationSource, "id" | "title">>,
): { ok: true; topics: TopicDraft[] } | { ok: false; error: string } {
  if (!structured || typeof structured !== "object") {
    return { ok: false, error: "output is not an object" };
  }
  const topics = (structured as { topics?: unknown }).topics;
  if (!Array.isArray(topics)) {
    return { ok: false, error: "topics is not an array" };
  }
  if (topics.length === 0) return { ok: true, topics: [] };

  const sourceIds = new Set(sources.map((source) => source.id));
  const titles = new Map(sources.map((source) => [source.id, source.title]));
  const used = new Set<string>();
  const result: TopicDraft[] = [];
  for (const raw of topics.slice(0, 3)) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    if (
      typeof item.title !== "string" ||
      typeof item.summary !== "string" ||
      typeof item.contentMd !== "string"
    ) {
      continue;
    }
    const ids = Array.isArray(item.sourceIds)
      ? [...new Set(item.sourceIds.filter((id): id is string => typeof id === "string"))]
      : [];
    if (ids.length < 3 || ids.some((id) => !sourceIds.has(id))) {
      return { ok: false, error: "invalid source ids" };
    }
    if (ids.some((id) => used.has(id))) {
      return { ok: false, error: "duplicate source ids" };
    }
    const contentMd = item.contentMd;
    if (!ids.some((id) => contentMd.includes(titles.get(id) ?? ""))) {
      return { ok: false, error: "content does not cite source titles" };
    }
    for (const id of ids) used.add(id);
    result.push({
      title: compact(item.title, 60),
      summary: compact(item.summary, 120),
      contentMd: contentMd.slice(0, 4_000),
      tags: Array.isArray(item.tags)
        ? item.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 5)
        : [],
      sourceIds: ids,
    });
  }
  if (result.length === 0) return { ok: false, error: "no valid topics" };
  return { ok: true, topics: result };
}
