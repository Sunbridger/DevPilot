export type AgentPhase = "plan" | "execute" | "review" | "summary";

export interface AgentLimits {
  maxTurns: number;
  maxBudgetUsd: number;
  timeoutMs: number;
}

export interface AgentRunRequest {
  taskId: string;
  phase: AgentPhase;
  cwd: string;
  prompt: string;
  limits: AgentLimits;
  outputSchema?: object;
  /** Plan 阶段额外只读目录（错题本投影） */
  readableDirs?: string[];
  /** 项目级权限；缺省为允许 Bash、允许联网 */
  permissions?: { allowBash: boolean; allowNetwork: boolean };
  /** 打包后必须显式指向 asar 之外的 CLI 二进制 */
  executablePath?: string;
  /** 外部取消（任务取消）会中止当前 Agent 会话 */
  signal?: AbortSignal;
}

export type AgentEventKind =
  | "session_started"
  | "assistant_text"
  | "tool_use"
  | "tool_result"
  | "result"
  | "error";

export interface AgentEvent {
  kind: AgentEventKind;
  payload: unknown;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
}

export interface AgentRunResult {
  sessionId: string;
  subtype: string;
  structured?: unknown;
  text?: string;
  costUsd: number;
  usage?: TokenUsage;
  /** SDK 在 result 事件后抛错时的原始错误信息 */
  errorMessage?: string;
  claudeCodeVersion?: string;
}
