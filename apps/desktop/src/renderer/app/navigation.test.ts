import { describe, expect, it } from "vitest";
import {
  ISSUE_TABS,
  goBack,
  goForward,
  initialNavState,
  issueFilterForTab,
  issueTabFromFilter,
  navigateTo,
  replaceRoute,
  resetTo,
} from "./navigation.ts";

describe("navigation stack", () => {
  it("starts on the issue list", () => {
    const state = initialNavState();
    expect(state.route).toEqual({ kind: "issues", filter: {} });
    expect(state.history).toHaveLength(1);
    expect(state.index).toBe(0);
  });

  it("pushes a route, goes back and forward", () => {
    let state = initialNavState();
    state = navigateTo(state, { kind: "issue", id: "i1" });

    expect(state.route.kind).toBe("issue");
    expect(state.index).toBe(1);

    state = goBack(state);
    expect(state.route).toEqual({ kind: "issues", filter: {} });

    state = goForward(state);
    expect(state.route.kind).toBe("issue");
  });

  it("replaces the current entry without growing history", () => {
    let state = initialNavState();
    state = replaceRoute(state, { kind: "issues", filter: { q: "cart" } });

    expect(state.history).toHaveLength(1);
    expect(state.route).toEqual({ kind: "issues", filter: { q: "cart" } });
  });

  it("reset clears history", () => {
    let state = initialNavState();
    state = navigateTo(state, { kind: "projects" });
    state = resetTo({ kind: "settings", section: "stats" });

    expect(state.history).toEqual([{ kind: "settings", section: "stats" }]);
    expect(state.index).toBe(0);
  });

  it("ignores pushing the route already displayed", () => {
    let state = initialNavState();
    state = navigateTo(state, { kind: "issues", filter: {} });

    expect(state.history).toHaveLength(1);
    expect(state.index).toBe(0);
  });

  it("drops forward history after a new push", () => {
    let state = initialNavState();
    state = navigateTo(state, { kind: "projects" });
    state = goBack(state);
    state = navigateTo(state, { kind: "settings" });

    expect(state.history.map((route) => route.kind)).toEqual([
      "issues",
      "settings",
    ]);
    expect(state.index).toBe(1);
  });
});

describe("issue tab memory", () => {
  it("maps every tab to its filter and back", () => {
    for (const tab of ISSUE_TABS) {
      expect(issueTabFromFilter(issueFilterForTab(tab.key))).toBe(tab.key);
    }
  });

  it("ignores project, search and severity when matching a tab", () => {
    expect(
      issueTabFromFilter({
        stage: "failed",
        projectId: "p1",
        q: "cart",
        severity: "high",
      }),
    ).toBe("failed");
  });

  it("falls back to all for an unknown status filter", () => {
    expect(issueTabFromFilter({ statuses: ["VERIFYING"] })).toBe("all");
  });
});
