import { describe, it, expect, vi } from "vitest";
import { getMergeTargets, mergeTask } from "../src/task-merge.ts";
import type { TaskMergeDeps } from "../src/task-merge.ts";

const TASK_ID = "abcdef12-3456-7890-abcd-ef1234567890";
const TASK_BRANCH = "devpilot/abcdef12";

function setup(overrides: {
  task?: Record<string, unknown>;
  project?: Record<string, unknown>;
  mergeResult?: unknown;
  cleanupThrows?: boolean;
  deleteThrows?: boolean;
  dirtyWorktree?: boolean;
  commitThrows?: boolean;
} = {}) {
  const task = {
    id: TASK_ID,
    issueId: "i1",
    projectId: "p1",
    status: "COMPLETED",
    origin: "auto",
    mergedAt: null,
    mergeCommit: null,
    mergedBranch: null,
    ...overrides.task,
  };
  const project = {
    path: "/repo",
    useWorktree: true,
    defaultBranch: "main",
    ...overrides.project,
  };
  const calls = {
    merges: [] as Array<{ id: string; input: unknown }>,
    removed: [] as string[],
    deleted: [] as string[],
    committed: [] as string[],
    logs: [] as unknown[],
  };
  const git = {
    listBranches: vi.fn(async () => ["main", TASK_BRANCH]),
    currentBranch: vi.fn(async () => "main"),
    isDirty: vi.fn(async () => false),
    branchExists: vi.fn(async (_repo: string, branch: string) =>
      branch === TASK_BRANCH || branch === "main",
    ),
    mergeBranch: vi.fn(
      async () => overrides.mergeResult ?? { ok: true, commit: "c0ffee", inPlace: true },
    ),
    deleteBranch: vi.fn(async (_repo: string, branch: string) => {
      if (overrides.deleteThrows) throw new Error("cannot delete");
      calls.deleted.push(branch);
    }),
  };
  const deps: TaskMergeDeps = {
    getTask: () => task as never,
    getProject: () => project as never,
    getIssueTitle: () => "同步异常：按钮点击回调中抛出",
    git: git as never,
    setMerge: (id, input) => calls.merges.push({ id, input }),
    isWorktreeDirty: vi.fn(async () => Boolean(overrides.dirtyWorktree)),
    commitWorktree: vi.fn(async () => {
      if (overrides.commitThrows) throw new Error("cannot commit");
      calls.committed.push(TASK_ID);
      return "sha";
    }),
    cleanupWorktree: async (id) => {
      if (overrides.cleanupThrows) throw new Error("cannot remove");
      calls.removed.push(id);
    },
    worktreeRoot: "/wt",
    now: () => 99,
    log: async (_id, payload) => {
      calls.logs.push(payload);
    },
  };
  return { deps, calls, git };
}

describe("getMergeTargets", () => {
  it("returns branches, current branch and merge state", async () => {
    const { deps } = setup();

    await expect(getMergeTargets(deps, TASK_ID)).resolves.toEqual({
      taskBranch: TASK_BRANCH,
      defaultBranch: "main",
      currentBranch: "main",
      dirty: false,
      branches: ["main", TASK_BRANCH],
      merged: null,
    });
  });

  it("reports an existing merge", async () => {
    const { deps } = setup({
      task: { mergedAt: 88, mergeCommit: "deadbeef", mergedBranch: "main" },
    });
    const targets = await getMergeTargets(deps, TASK_ID);
    expect(targets.merged).toEqual({
      commit: "deadbeef",
      branch: "main",
      at: 88,
    });
  });
});

describe("mergeTask", () => {
  it("merges, records the result and cleans up", async () => {
    const { deps, calls, git } = setup();

    const result = await mergeTask(deps, {
      taskId: TASK_ID,
      targetBranch: "main",
      removeWorktree: true,
    });

    expect(result).toEqual({
      commit: "c0ffee",
      targetBranch: "main",
      removedWorktree: true,
      warning: null,
    });
    expect(calls.merges).toEqual([
      { id: TASK_ID, input: { commit: "c0ffee", branch: "main", at: 99 } },
    ]);
    expect(git.mergeBranch).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "merge: 同步异常：按钮点击回调中抛出 (abcdef12)",
      }),
    );
    expect(calls.removed).toEqual([TASK_ID]);
    expect(calls.deleted).toEqual([TASK_BRANCH]);
    expect(calls.logs).toHaveLength(1);
  });

  it("keeps the worktree when the user opts out", async () => {
    const { deps, calls } = setup();

    const result = await mergeTask(deps, {
      taskId: TASK_ID,
      targetBranch: "main",
      removeWorktree: false,
    });

    expect(result.removedWorktree).toBe(false);
    expect(calls.removed).toEqual([]);
    expect(calls.deleted).toEqual([]);
  });

  it("rejects a task that is not completed", async () => {
    const { deps } = setup({ task: { status: "VERIFYING" } });
    await expect(
      mergeTask(deps, { taskId: TASK_ID, targetBranch: "main", removeWorktree: true }),
    ).rejects.toThrow("NOT_COMPLETED");
  });

  it("rejects a project without worktrees", async () => {
    const { deps } = setup({ project: { useWorktree: false } });
    await expect(
      mergeTask(deps, { taskId: TASK_ID, targetBranch: "main", removeWorktree: true }),
    ).rejects.toThrow("NO_WORKTREE");
  });

  it("rejects an already merged task", async () => {
    const { deps } = setup({ task: { mergedAt: 1 } });
    await expect(
      mergeTask(deps, { taskId: TASK_ID, targetBranch: "main", removeWorktree: true }),
    ).rejects.toThrow("ALREADY_MERGED");
  });

  it("rejects the task branch as target", async () => {
    const { deps } = setup();
    await expect(
      mergeTask(deps, {
        taskId: TASK_ID,
        targetBranch: TASK_BRANCH,
        removeWorktree: true,
      }),
    ).rejects.toThrow("SAME_BRANCH");
  });

  it("rejects a missing task branch", async () => {
    const { deps, git } = setup();
    git.branchExists.mockResolvedValue(false);
    await expect(
      mergeTask(deps, { taskId: TASK_ID, targetBranch: "main", removeWorktree: true }),
    ).rejects.toThrow("BRANCH_MISSING");
  });

  it("surfaces conflicts without recording a merge", async () => {
    const { deps, calls } = setup({
      mergeResult: { ok: false, code: "CONFLICT", files: ["a.ts", "b.ts"] },
    });
    await expect(
      mergeTask(deps, { taskId: TASK_ID, targetBranch: "main", removeWorktree: true }),
    ).rejects.toThrow("CONFLICT:a.ts,b.ts");
    expect(calls.merges).toEqual([]);
  });

  it("commits leftover worktree changes before merging", async () => {
    const { deps, calls } = setup({ dirtyWorktree: true });
    const result = await mergeTask(deps, {
      taskId: TASK_ID,
      targetBranch: "main",
      removeWorktree: true,
    });
    expect(result.commit).toBe("c0ffee");
    expect(calls.committed).toEqual([TASK_ID]);
  });

  it("refuses to merge when leftover changes cannot be committed", async () => {
    const { deps, git } = setup({ dirtyWorktree: true, commitThrows: true });
    await expect(
      mergeTask(deps, { taskId: TASK_ID, targetBranch: "main", removeWorktree: true }),
    ).rejects.toThrow("WORKTREE_DIRTY");
    expect(git.mergeBranch).not.toHaveBeenCalled();
  });

  it("still records the merge when logging fails", async () => {
    const { deps } = setup();
    deps.log = async () => {
      throw new Error("db busy");
    };
    await expect(
      mergeTask(deps, { taskId: TASK_ID, targetBranch: "main", removeWorktree: false }),
    ).resolves.toMatchObject({ commit: "c0ffee" });
  });

  it("keeps the merge when worktree removal fails", async () => {
    const { deps } = setup({ cleanupThrows: true });
    const result = await mergeTask(deps, {
      taskId: TASK_ID,
      targetBranch: "main",
      removeWorktree: true,
    });
    expect(result.warning).toContain("WORKTREE_REMOVE_FAILED");
  });

  it("keeps the merge when branch deletion fails", async () => {
    const { deps } = setup({ deleteThrows: true });
    const result = await mergeTask(deps, {
      taskId: TASK_ID,
      targetBranch: "main",
      removeWorktree: true,
    });
    expect(result.warning).toContain("BRANCH_DELETE_FAILED");
  });
});
