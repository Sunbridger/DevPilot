import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { openDb } from "../src/client.ts";

describe("migrations", () => {
  it("records applied migrations", () => {
    const d = openDb(":memory:");
    const rows = d.sqlite
      .prepare("SELECT name FROM schema_migrations")
      .all() as Array<{ name: string }>;
    expect(rows.map((r) => r.name)).toContain("0001_init.sql");
  });

  it("reopens an existing database without failing", () => {
    const file = join(mkdtempSync(join(tmpdir(), "devpilot-db-")), "app.db");
    openDb(file).sqlite.close();
    expect(() => openDb(file).sqlite.close()).not.toThrow();
  });
});
