import { describe, it, expect } from "vitest";
import { NOW, seededDb } from "./helpers.ts";
import { BindingRepo } from "../src/repositories/bindings.ts";

describe("issue project bindings", () => {
  it("does not let auto-matching overwrite a manual binding", async () => {
    const { handle } = seededDb();
    const repo = new BindingRepo(handle);

    expect(await repo.bind("i1", "p1", "manual", NOW)).toBe("bound");
    expect(await repo.bind("i1", "p1", "auto", NOW)).toBe("ignored");

    expect(await repo.resolve("i1")).toMatchObject({ projectId: "p1", source: "manual" });
  });

  it("lets a manual binding replace an earlier auto binding", async () => {
    const { handle } = seededDb();
    const repo = new BindingRepo(handle);

    await repo.bind("i2", "p1", "auto", NOW);
    expect(await repo.bind("i2", "p1", "manual", NOW)).toBe("bound");

    expect(await repo.resolve("i2")).toMatchObject({ source: "manual" });
  });

  it("returns null for an unbound issue", async () => {
    const { handle } = seededDb();
    const repo = new BindingRepo(handle);
    expect(await repo.resolve("i2")).toBeNull();
  });
});
