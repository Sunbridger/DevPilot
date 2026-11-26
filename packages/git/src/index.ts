export { gitExec } from "./exec.ts";
export {
  createWorktree,
  inspectWorktree,
  removeWorktree,
  resolveBaseCommit,
} from "./manager.ts";
export type { CreateWorktreeInput, StepInspection, WorktreeInfo } from "./manager.ts";
export { captureWorktreeTree, collectPatch } from "./baseline.ts";
export type { CollectedPatch } from "./baseline.ts";
export { BaseRefError, WorktreeConflictError } from "./errors.ts";
export {
  ProjectError,
  checkProjectHealth,
  registerProject,
} from "./project.ts";
export type {
  ProjectErrorCode,
  ProjectHealth,
  ProjectRecord,
  ProjectStore,
  RegisterProjectInput,
} from "./project.ts";
