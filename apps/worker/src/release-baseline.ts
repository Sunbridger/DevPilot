export type ReleaseResolveResult =
  | { ok: true; commit: string }
  | {
      ok: false;
      reason: "release_missing" | "release_forbidden" | "commit_missing" | "retry";
    };

export interface ReleaseResolver {
  resolve(
    projectId: string,
    repoPath: string,
    version: string,
  ): Promise<ReleaseResolveResult>;
}

export interface ReleaseResolverDeps {
  /** 需要 projectId 才能选中该项目自己的 Sentry 连接器与 token */
  fetchRelease(
    projectId: string,
    version: string,
  ): Promise<{ commit: string | null } | { missing: true }>;
  resolveCommit(repoPath: string, rev: string): Promise<string | null>;
  fetchCommit(repoPath: string, sha: string): Promise<boolean>;
  now(): number;
}

const RETRY_TTL = 10 * 60_000;
const FORBIDDEN_TTL = 30 * 60_000;

/**
 * release → commit 的解析与进程内缓存。
 * 成功与 commit_missing 按版本永久缓存；可重试错误按原因退避，避免每轮 sweep 打 Sentry。
 */
export function createReleaseResolver(
  deps: ReleaseResolverDeps,
): ReleaseResolver {
  const cache = new Map<
    string,
    { result: ReleaseResolveResult; at: number }
  >();

  function ttlOf(result: ReleaseResolveResult): number {
    if (result.ok) return Number.POSITIVE_INFINITY;
    if (result.reason === "commit_missing") return Number.POSITIVE_INFINITY;
    if (result.reason === "release_forbidden") return FORBIDDEN_TTL;
    return RETRY_TTL;
  }

  return {
    async resolve(projectId, repoPath, version) {
      const key = `${projectId}:${version}`;
      const now = deps.now();
      const hit = cache.get(key);
      if (hit) {
        const ttl = ttlOf(hit.result);
        if (now - hit.at < ttl) return hit.result;
      }

      const store = (result: ReleaseResolveResult) => {
        cache.set(key, { result, at: now });
        return result;
      };

      let release: { commit: string | null } | { missing: true };
      try {
        release = await deps.fetchRelease(projectId, version);
      } catch (err) {
        const status = (err as { status?: number }).status;
        return store({
          ok: false,
          reason:
            status === 401 || status === 403 ? "release_forbidden" : "retry",
        });
      }

      if ("missing" in release) {
        return store({ ok: false, reason: "release_missing" });
      }
      if (!release.commit) {
        return store({ ok: false, reason: "commit_missing" });
      }

      let sha = await deps.resolveCommit(repoPath, release.commit);
      if (!sha) {
        const fetched = await deps.fetchCommit(repoPath, release.commit);
        if (!fetched) return store({ ok: false, reason: "commit_missing" });
        sha = await deps.resolveCommit(repoPath, release.commit);
      }
      if (!sha) return store({ ok: false, reason: "commit_missing" });
      return store({ ok: true, commit: sha });
    },
  };
}
