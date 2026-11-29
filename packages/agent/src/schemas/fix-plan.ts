export const FixPlanSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "rootCause", "files", "steps", "testPlan", "risks"],
  properties: {
    summary: { type: "string" },
    // 兼容模型把 confidence 放到顶层的常见错误；TaskManager 会归一化。
    confidence: { enum: ["high", "medium", "low"] },
    rootCause: {
      type: "object",
      additionalProperties: false,
      required: ["statement", "evidence"],
      properties: {
        statement: { type: "string" },
        evidence: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["file", "line", "why"],
            properties: {
              file: { type: "string" },
              line: { type: "number" },
              why: { type: "string" },
            },
          },
        },
        confidence: { enum: ["high", "medium", "low"] },
      },
    },
    repro: {
      type: "object",
      additionalProperties: false,
      properties: {
        strategy: { enum: ["existing_test", "new_test", "manual_steps", "none"] },
        testFile: { type: "string" },
        testName: { type: "string" },
        steps: { type: "array", items: { type: "string" } },
      },
    },
    files: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["path", "reason"],
        properties: {
          path: { type: "string" },
          reason: { type: "string" },
        },
      },
    },
    steps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["order", "description"],
        properties: {
          order: { type: "number" },
          description: { type: "string" },
          targetFile: { type: "string" },
        },
      },
    },
    testPlan: { type: "array", items: { type: "string" } },
    risks: { type: "array", items: { type: "string" } },
    assumptions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["statement", "ifWrong", "impact"],
        properties: {
          statement: { type: "string" },
          ifWrong: { type: "string" },
          impact: { enum: ["low", "high"] },
        },
      },
    },
    alternatives: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["approach", "whyNot"],
        properties: {
          approach: { type: "string" },
          whyNot: { type: "string" },
        },
      },
    },
    blocked: {
      type: "object",
      additionalProperties: false,
      required: ["reason", "needed"],
      properties: {
        reason: { type: "string", minLength: 1 },
        needed: { type: "array", items: { type: "string" } },
      },
    },
  },
} as const;

export type FixPlan = {
  summary: string;
  rootCause: {
    statement: string;
    evidence: Array<{ file: string; line: number; why: string }>;
    confidence: "high" | "medium" | "low";
  };
  repro?: {
    strategy: "existing_test" | "new_test" | "manual_steps" | "none";
    testFile?: string;
    testName?: string;
    steps?: string[];
  };
  files: Array<{ path: string; reason: string }>;
  steps: Array<{ order: number; description: string; targetFile?: string }>;
  testPlan: string[];
  risks: string[];
  assumptions?: Array<{
    statement: string;
    ifWrong: string;
    impact: "low" | "high";
  }>;
  alternatives?: Array<{ approach: string; whyNot: string }>;
  blocked?: { reason: string; needed: string[] };
};
