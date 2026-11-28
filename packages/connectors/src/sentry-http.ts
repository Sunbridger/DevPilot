import type { SentryClient } from "./sentry.ts";

export interface SentryHttpConfig {
  /** 例如 https://de.sentry.io；末尾斜杠会被去掉 */
  baseUrl: string;
  orgSlug: string;
  /** 项目级拉取；缺省时退化为组织级（仅供旧数据/测试） */
  projectSlug?: string;
  token: string;
  /** Sentry 搜索语法，默认 is:unresolved */
  query?: string;
  /** 例如 14d */
  statsPeriod?: string;
  pageSize?: number;
}

export interface SentryProject {
  id: string;
  slug: string;
  name: string;
}

export class SentryHttpError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "SentryHttpError";
  }
}

export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

/** 从 Sentry 的 Link 响应头里取 rel="next" 的 cursor。 */
export function nextCursorFromLink(link: string | null): string | undefined {
  if (!link) return undefined;
  for (const part of link.split(/,\s*(?=<)/)) {
    if (!/rel="next"/.test(part) || !/results="true"/.test(part)) continue;
    const match = /cursor="([^"]+)"/.exec(part);
    if (match) return match[1];
  }
  return undefined;
}

function retryAfterMs(headers: Headers): number | undefined {
  const raw = headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

export class SentryHttpClient implements SentryClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly config: SentryHttpConfig,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.fetchImpl = fetchImpl;
  }

  private async get(path: string): Promise<{ body: unknown; headers: Headers }> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/0${path}`, {
      headers: {
        Authorization: `Bearer ${this.config.token}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new SentryHttpError(
        `Sentry ${res.status} ${res.statusText}: ${detail.slice(0, 300)}`,
        res.status,
        retryAfterMs(res.headers),
      );
    }
    return { body: await res.json(), headers: res.headers };
  }

  async listIssues(cursor?: string): Promise<{ issues: unknown[]; nextCursor?: string }> {
    const params = new URLSearchParams({
      query: this.config.query ?? "is:unresolved",
      statsPeriod: this.config.statsPeriod ?? "14d",
      sort: "date",
      limit: String(this.config.pageSize ?? 100),
    });
    if (cursor) params.set("cursor", cursor);

    const scope = this.config.projectSlug
      ? `/projects/${encodeURIComponent(this.config.orgSlug)}/${encodeURIComponent(this.config.projectSlug)}`
      : `/organizations/${encodeURIComponent(this.config.orgSlug)}`;
    const { body, headers } = await this.get(`${scope}/issues/?${params}`);
    return {
      issues: Array.isArray(body) ? body : [],
      nextCursor: nextCursorFromLink(headers.get("link")),
    };
  }

  /** 拉取该 issue 的最新事件，用于补堆栈。404 视为没有事件。 */
  async fetchLatestEvent(issueId: string): Promise<unknown | null> {
    try {
      const { body } = await this.get(
        `/issues/${encodeURIComponent(issueId)}/events/latest/`,
      );
      return body;
    } catch (err) {
      if (err instanceof SentryHttpError && err.status === 404) return null;
      throw err;
    }
  }

  /**
   * 读取某个 release 对应的 commit。
   * Sentry 的 release 详情只有 lastCommit / versionInfo；提交列表是独立分页接口，这里不用。
   */
  async fetchRelease(
    version: string,
  ): Promise<{ commit: string | null } | { missing: true }> {
    try {
      const { body } = await this.get(
        `/organizations/${encodeURIComponent(this.config.orgSlug)}/releases/${encodeURIComponent(version)}/`,
      );
      const release = (body ?? {}) as Record<string, any>;
      const lastCommit = release.lastCommit?.id;
      if (typeof lastCommit === "string" && lastCommit.length > 0) {
        return { commit: lastCommit };
      }
      const buildHash = release.versionInfo?.buildHash;
      if (typeof buildHash === "string" && /^[0-9a-f]{7,40}$/i.test(buildHash)) {
        return { commit: buildHash };
      }
      return { commit: null };
    } catch (err) {
      if (err instanceof SentryHttpError && err.status === 404) {
        return { missing: true };
      }
      throw err;
    }
  }

  /** 最多 maxPages 页；用于测试连接时的映射下拉。 */
  async listProjects(maxPages = 3): Promise<SentryProject[]> {
    const projects: SentryProject[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({ per_page: "100" });
      if (cursor) params.set("cursor", cursor);
      const { body, headers } = await this.get(
        `/organizations/${encodeURIComponent(this.config.orgSlug)}/projects/?${params}`,
      );
      if (!Array.isArray(body)) break;
      for (const raw of body as Array<Record<string, unknown>>) {
        const slug = raw.slug ?? raw.id;
        if (!slug) continue;
        projects.push({
          id: String(raw.id ?? slug),
          slug: String(slug),
          name: String(raw.name ?? slug),
        });
      }
      cursor = nextCursorFromLink(headers.get("link"));
      if (!cursor) break;
    }
    return projects;
  }

  async testConnection(): Promise<{
    organization: { id: string; slug: string; name: string };
    projects: SentryProject[];
  }> {
    const { body } = await this.get(
      `/organizations/${encodeURIComponent(this.config.orgSlug)}/`,
    );
    const org = (body ?? {}) as Record<string, unknown>;
    return {
      organization: {
        id: String(org.id ?? ""),
        slug: String(org.slug ?? this.config.orgSlug),
        name: String(org.name ?? this.config.orgSlug),
      },
      projects: await this.listProjects(),
    };
  }
}
