import { describe, it, expect } from "vitest";
import { mapIssue } from "../src/issue-queries.ts";

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "i1",
    issue_number: 7,
    title: "boom",
    description_md: "desc",
    severity: "high",
    source_status: "open",
    local_status: "todo",
    source_url: "https://sentry.io/x",
    stack_trace: null,
    source_project_slug: "web",
    first_seen_at: 1,
    last_seen_at: 2,
    created_at: 1,
    updated_at: 2,
    source: "sentry",
    project_id: "p1",
    project_name: "proj",
    task_id: null,
    task_status: null,
    task_step: null,
    task_attempt: null,
    task_cost: null,
    task_updated_at: null,
    cancel_requested_at: null,
    latest_task_status: null,
    latest_task_id: null,
    release_version: null,
    release_commit: null,
    autofix_blocked: null,
    ...overrides,
  };
}

describe("issue queries", () => {
  it("exposes autofix fields on every row, including nulls", () => {
    const issue = mapIssue(row());
    expect(issue).toMatchObject({
      releaseVersion: null,
      releaseCommit: null,
      autofixBlocked: null,
    });
  });

  it("maps a blocked issue with its release", () => {
    const issue = mapIssue(
      row({
        release_version: "v1",
        release_commit: "abc1234",
        autofix_blocked: "commit_missing",
      }),
    );
    expect(issue).toMatchObject({
      releaseVersion: "v1",
      releaseCommit: "abc1234",
      autofixBlocked: "commit_missing",
    });
  });
});
