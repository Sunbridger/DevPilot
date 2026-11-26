import { describe, it, expect } from "vitest";
import { buildExecuteOptions, buildPlanOptions } from "../src/policies.ts";

describe("agent tool policies", () => {
  it("gives the plan phase no shell and no write tools", () => {
    const o = buildPlanOptions({ cwd: "/tmp/wt" });
    expect(o.tools).toEqual(["Read", "Grep", "Glob"]);
    expect(o.disallowedTools).toContain("Bash");
    expect(o.disallowedTools).toContain("Write");
    expect(o.permissionMode).toBe("dontAsk");
    expect(o.settingSources).toEqual(["user", "project", "local"]);
  });

  it("removes the OS sandbox and applies project permissions", () => {
    const allowed = buildExecuteOptions({
      cwd: "/tmp/wt",
      allowBash: true,
      allowNetwork: true,
    });
    const settings = allowed.settings as any;

    expect(settings.sandbox).toBeUndefined();
    expect(settings.permissions.blockReadsOutsideWorkingDirectories).toBe(true);
    expect(settings.permissions.blockWritesOutsideWorkingDirectories).toBe(true);
    expect(allowed.settingSources).toEqual(["user", "project", "local"]);
    expect(allowed.tools).toContain("Bash");
    expect(allowed.allowedTools).toContain("Bash");

    const noBash = buildExecuteOptions({
      cwd: "/tmp/wt",
      allowBash: false,
      allowNetwork: false,
    });
    expect(noBash.tools).not.toContain("Bash");
    expect(noBash.disallowedTools).toContain("Bash");
  });

  it("installs the path/git guard hook in both phases", () => {
    for (const o of [
      buildPlanOptions({ cwd: "/tmp/wt" }),
      buildExecuteOptions({ cwd: "/tmp/wt" }),
    ]) {
      const hooks = o.hooks as { PreToolUse?: unknown[] } | undefined;
      expect(hooks?.PreToolUse).toHaveLength(1);
    }
  });

  it("never enables bypassPermissions", () => {
    for (const o of [buildPlanOptions({ cwd: "/tmp/wt" }), buildExecuteOptions({ cwd: "/tmp/wt" })]) {
      expect(o.permissionMode).not.toBe("bypassPermissions");
      expect(o.allowDangerouslySkipPermissions).toBeUndefined();
    }
  });
});
