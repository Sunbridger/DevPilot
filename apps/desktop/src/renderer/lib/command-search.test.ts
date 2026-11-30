import { describe, expect, it } from "vitest";
import { filterByQuery, matchesQuery } from "./command-search.ts";

describe("command search", () => {
  it("matches everything for an empty query", () => {
    expect(matchesQuery("demo", "")).toBe(true);
    expect(matchesQuery("demo", "   ")).toBe(true);
  });

  it("matches case-insensitive substrings", () => {
    expect(matchesQuery("DevPilot Demo", "demo")).toBe(true);
    expect(matchesQuery("/Users/you/demo", "users")).toBe(true);
    expect(matchesQuery("demo", "sentry")).toBe(false);
  });

  it("filters items by their text", () => {
    const items = [
      { name: "demo", path: "/tmp/demo" },
      { name: "shop", path: "/tmp/shop" },
    ];
    expect(
      filterByQuery(items, "shop", (item) => `${item.name} ${item.path}`),
    ).toEqual([items[1]]);
    expect(filterByQuery(items, "", (item) => item.name)).toEqual(items);
  });
});
