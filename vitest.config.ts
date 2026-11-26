import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // RTL 的自动 cleanup 依赖全局 afterEach；没有它，上一个用例的 DOM 会留在下一个用例里
    globals: true,
    include: [
      "packages/*/test/**/*.test.ts",
      "apps/*/test/**/*.test.ts",
      "scripts/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.tsx",
    ],
    passWithNoTests: false,
  },
});
