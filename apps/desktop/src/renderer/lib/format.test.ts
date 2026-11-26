import { describe, expect, it } from "vitest";
import { CNY_PER_USD, money } from "./format.ts";

describe("money", () => {
  it("renders costs in CNY using the fixed estimate rate", () => {
    expect(money(0.4)).toBe(`¥${(0.4 * CNY_PER_USD).toFixed(2)}`);
    expect(money(0.01)).toBe(`¥${(0.01 * CNY_PER_USD).toFixed(3)}`);
    expect(money(0)).toBe("—");
  });
});
