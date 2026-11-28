import { describe, it, expect, vi } from "vitest";
import { createReleaseResolver } from "../src/release-baseline.ts";

const MIN = 60_000;

function setup(overrides: {
  fetchRelease?: (
    projectId: string,
    version: string,
  ) => Promise<{ commit: string | null } | { missing: true }>;
  resolveCommit?: (repo: string, rev: string) => Promise<string | null>;
  fetchCommit?: (repo: string, sha: string) => Promise<boolean>;
} = {}) {
  const calls = { fetchRelease: [] as string[], fetchCommit: [] as string[] };
  const fetchRelease = vi.fn(
    overrides.fetchRelease ??
      (async (_projectId: string, version: string) => {
        calls.fetchRelease.push(version);
        return { commit: "abc1234" };
      }),
  );
  const resolveCommit = vi.fn(
    overrides.resolveCommit ??
      (async () => "abc1234"),
  );
  const fetchCommit = vi.fn(
    overrides.fetchCommit ??
      (async (_repo: string, sha: string) => {
        calls.fetchCommit.push(sha);
        return true;
      }),
  );
  const clock = { now: 1_000_000 };
  const resolver = createReleaseResolver({
    fetchRelease,
    resolveCommit,
    fetchCommit,
    now: () => clock.now,
  });
  return { resolver, fetchRelease, resolveCommit, fetchCommit, clock, calls };
}

describe("release resolver", () => {
  it("resolves a release to a commit and caches the success", async () => {
    const { resolver, fetchRelease } = setup();
    await expect(resolver.resolve("p1", "/repo", "v1")).resolves.toEqual({
      ok: true,
      commit: "abc1234",
    });
    await resolver.resolve("p1", "/repo", "v1");
    expect(fetchRelease).toHaveBeenCalledTimes(1);
  });

  it("fetches the commit once when it is missing locally", async () => {
    let local = false;
    const { resolver, fetchCommit } = setup({
      resolveCommit: async () => (local ? "abc1234" : null),
      fetchCommit: async () => {
        local = true;
        return true;
      },
    });
    await expect(resolver.resolve("p1", "/repo", "v1")).resolves.toEqual({
      ok: true,
      commit: "abc1234",
    });
    expect(fetchCommit).toHaveBeenCalledTimes(1);
  });

  it("reports release_missing for a 404 and retries after 10 minutes", async () => {
    let missing = true;
    const { resolver, fetchRelease, clock } = setup({
      fetchRelease: async () => (missing ? { missing: true } : { commit: "abc1234" }),
    });
    await expect(resolver.resolve("p1", "/repo", "v1")).resolves.toEqual({
      ok: false,
      reason: "release_missing",
    });
    await resolver.resolve("p1", "/repo", "v1");
    expect(fetchRelease).toHaveBeenCalledTimes(1);

    clock.now += 10 * MIN;
    missing = false;
    await expect(resolver.resolve("p1", "/repo", "v1")).resolves.toEqual({
      ok: true,
      commit: "abc1234",
    });
  });

  it("backs off 30 minutes on a forbidden release read", async () => {
    const { resolver, fetchRelease, clock } = setup({
      fetchRelease: async () => {
        throw Object.assign(new Error("forbidden"), { status: 403 });
      },
    });
    await expect(resolver.resolve("p1", "/repo", "v1")).resolves.toEqual({
      ok: false,
      reason: "release_forbidden",
    });
    clock.now += 10 * MIN;
    await resolver.resolve("p1", "/repo", "v1");
    expect(fetchRelease).toHaveBeenCalledTimes(1);

    clock.now += 21 * MIN;
    await resolver.resolve("p1", "/repo", "v1");
    expect(fetchRelease).toHaveBeenCalledTimes(2);
  });

  it("reports commit_missing when the release has no commit", async () => {
    const { resolver } = setup({ fetchRelease: async () => ({ commit: null }) });
    await expect(resolver.resolve("p1", "/repo", "v1")).resolves.toEqual({
      ok: false,
      reason: "commit_missing",
    });
  });

  it("reports commit_missing when fetch cannot find the sha", async () => {
    const { resolver } = setup({
      resolveCommit: async () => null,
      fetchCommit: async () => false,
    });
    await expect(resolver.resolve("p1", "/repo", "v1")).resolves.toEqual({
      ok: false,
      reason: "commit_missing",
    });
  });

  it("treats other errors as retryable without marking blocked", async () => {
    const { resolver } = setup({
      fetchRelease: async () => {
        throw Object.assign(new Error("boom"), { status: 500 });
      },
    });
    await expect(resolver.resolve("p1", "/repo", "v1")).resolves.toEqual({
      ok: false,
      reason: "retry",
    });
  });
});
