import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("fixture gitignore", () => {
  it("tracks fixture logs", () => {
    const result = spawnSync("git", ["check-ignore", "-v", "test/fixtures/keep.log"], { encoding: "utf8" });
    if (result.status !== 0) return;
    const pattern = (result.stdout.split("\t")[0] ?? "").split(":").pop() ?? "";
    expect(pattern.startsWith("!")).toBe(true);
  });
});
