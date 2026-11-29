const HEADING = /^#\s+.*(?:\r?\n)+/;

/** 正文开头的一级标题由页面标题承担，避免查看时出现两个不同标题。 */
export function bodyOfContent(contentMd: string): string {
  const match = HEADING.exec(contentMd);
  return match ? contentMd.slice(match[0].length) : contentMd;
}

/** 保存时用编辑后的标题重写 H1，记忆文件与导出的 Markdown 仍有标题。 */
export function withTitleHeading(title: string, body: string): string {
  return `# ${title.trim()}\n\n${bodyOfContent(body).trimStart()}`;
}
