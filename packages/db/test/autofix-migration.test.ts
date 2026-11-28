import { describe, it, expect } from "vitest";
import { openDb, IssueRepo, TaskRepo } from "@devpilot/db";

describe("autofix migration", () => {
  it("adds autofix columns with defaults", () => {
    const d = openDb(":memory:");
    d.sqlite.exec(`INSERT INTO projects (id,name,path,default_branch,created_at,updated_at)
      VALUES ('p1','p','/tmp/p','main',0,0)`);
    const row = d.sqlite.prepare(
      "SELECT auto_fix, auto_fix_require_approval, auto_fix_max_queued, auto_fix_daily_budget_cny FROM projects WHERE id='p1'",
    ).get() as any;
    expect(row).toEqual({
      auto_fix: 0,
      auto_fix_require_approval: 1,
      auto_fix_max_queued: 1,
      auto_fix_daily_budget_cny: 20,
    });
  });

  it("setBlocked only reports the first transition", () => {
    const d = openDb(":memory:");
    const repo = new IssueRepo(d);
    d.sqlite.exec(
      `INSERT INTO connectors (id,type,name,config_enc,created_at) VALUES ('c1','sentry','s',x'00',0)`,
    );
    d.sqlite.exec(
      `INSERT INTO issues (id,connector_id,external_id,title,description_md,severity,source_status,content_hash,first_seen_at,last_seen_at,created_at,updated_at)
      VALUES ('i1','c1','e1','t','d','high','open','h',0,0,0,0)`,
    );
    expect(repo.setBlocked("i1", "release_missing", 1)).toBe(true);
    expect(repo.setBlocked("i1", "release_missing", 2)).toBe(false);
  });

  it("records merge metadata on a task", () => {
    const d = openDb(":memory:");
    d.sqlite.exec(`
      INSERT INTO connectors (id,type,name,config_enc,created_at) VALUES ('c1','sentry','s',x'00',0);
      INSERT INTO projects (id,name,path,default_branch,created_at,updated_at) VALUES ('p1','p','/tmp/p','main',0,0);
      INSERT INTO issues (id,connector_id,external_id,title,description_md,severity,source_status,content_hash,first_seen_at,last_seen_at,created_at,updated_at)
        VALUES ('i1','c1','e1','t','d','high','open','h',0,0,0,0);
      INSERT INTO agent_tasks (id,issue_id,project_id,status,created_at,updated_at) VALUES ('t1','i1','p1','COMPLETED',0,0);
    `);
    const repo = new TaskRepo(d);
    repo.setMerge("t1", { commit: "abc1234", branch: "main", at: 99 });
    const row = d.sqlite
      .prepare("SELECT merged_at, merge_commit, merged_branch FROM agent_tasks WHERE id='t1'")
      .get();
    expect(row).toEqual({
      merged_at: 99,
      merge_commit: "abc1234",
      merged_branch: "main",
    });
  });
});
