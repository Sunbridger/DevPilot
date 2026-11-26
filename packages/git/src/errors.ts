export class BaseRefError extends Error {
  readonly code = "BASE_REF_UNRESOLVED";
  constructor(readonly baseRef: string) {
    super(`BASE_REF_UNRESOLVED: ${baseRef}`);
    this.name = "BaseRefError";
  }
}

export class WorktreeConflictError extends Error {
  readonly code = "WORKTREE_CONFLICT";
  constructor(readonly path: string) {
    super(`WORKTREE_CONFLICT: ${path} exists but is not a usable worktree`);
    this.name = "WorktreeConflictError";
  }
}
