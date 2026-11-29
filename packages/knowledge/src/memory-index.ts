export interface MemoryIndexEntry {
  id: string;
  kind: "topic" | "postmortem";
  fileName: string;
  title: string;
  summary: string;
  tags: string[];
  pinned: boolean;
}

const TOPIC_LIMIT = 10;
const POSTMORTEM_LIMIT = 20;
const TOTAL_CHARS = 2_750;
const TITLE_CHARS = 40;
const SUMMARY_CHARS = 80;
const TAG_COUNT = 3;
const TAG_CHARS = 60;

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}

function line(entry: MemoryIndexEntry): string {
  const tags = entry.tags
    .slice(0, TAG_COUNT)
    .map((tag) => clip(tag, TAG_CHARS))
    .join("、");
  return `- ${entry.fileName} | ${clip(entry.title, TITLE_CHARS)} | 涉及 ${
    tags || "（未记录）"
  } | ${clip(entry.summary, SUMMARY_CHARS)}`;
}

/** MEMORY.md 的内容：主题优先，原始复盘其次，整体硬上限。 */
export function buildMemoryIndex(entries: MemoryIndexEntry[]): string {
  const header = ["# 项目记忆", ""];
  let used = header.join("\n").length;
  const sections: string[] = [];

  const render = (label: string, list: MemoryIndexEntry[]) => {
    const lines: string[] = [];
    for (const entry of list) {
      const text = line(entry);
      if (used + text.length + 1 > TOTAL_CHARS) break;
      lines.push(text);
      used += text.length + 1;
    }
    if (lines.length > 0) sections.push("", `## ${label}`, ...lines);
  };

  render(
    "主题记忆",
    entries.filter((entry) => entry.kind === "topic").slice(0, TOPIC_LIMIT),
  );
  render(
    "最近复盘",
    entries
      .filter((entry) => entry.kind === "postmortem")
      .slice(0, POSTMORTEM_LIMIT),
  );

  return [...header, ...sections].join("\n") + "\n";
}
