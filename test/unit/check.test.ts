import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { staticFindings } from "../../src/check/static.js";
import { parseConfig } from "../../src/config/schema.js";
import { parse } from "yaml";

function repo(): string {
  return mkdtempSync(join(tmpdir(), "sandcanary-check-"));
}

describe("static check", () => {
  it("reports a wrong job name and more than one job", () => {
    const root = repo();
    mkdirSync(join(root, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(root, ".github", "workflows", "copilot-setup-steps.yml"),
      "on: pull_request\njobs:\n  setup:\n    runs-on: ubuntu-latest\n  extra:\n    runs-on: ubuntu-latest\n",
    );
    const findings = staticFindings(root, parseConfig({ version: 1 }));
    expect(findings.filter((item) => item.code === "ENV009").length).toBeGreaterThan(0);
    expect(findings.some((item) => /copilot-setup-steps/.test(item.evidence))).toBe(true);
    const doc = parse(
      "on:\n  pull_request:\njobs:\n  copilot-setup-steps:\n    runs-on: ubuntu-latest\n",
      { version: "1.2" },
    ) as { on: unknown };
    expect(doc.on).not.toBe(true);
  });

  it("reports malformed JSON, unknown keys, and a missing Dockerfile", () => {
    const root = repo();
    mkdirSync(join(root, ".cursor"), { recursive: true });
    writeFileSync(join(root, ".cursor", "environment.json"), "{");
    expect(staticFindings(root, parseConfig({ version: 1 })).some((item) => item.severity === "error" && item.code === "ENV009")).toBe(true);
    writeFileSync(
      join(root, ".cursor", "environment.json"),
      JSON.stringify({ install: "npm ci", extra: true, build: { dockerfile: "Dockerfile.missing" } }),
    );
    const findings = staticFindings(root, parseConfig({ version: 1 }));
    expect(findings.some((item) => item.severity === "warning" && /extra/.test(item.evidence))).toBe(true);
    expect(findings.some((item) => item.severity === "error" && /Dockerfile.missing/.test(item.evidence))).toBe(true);
  });

  it("reports a registry host that no allowlist covers", () => {
    const root = repo();
    writeFileSync(join(root, ".npmrc"), "registry=https://npm.internal.example/group/\n");
    const findings = staticFindings(root, parseConfig({ version: 1, targets: ["copilot"] }));
    const hit = findings.find((item) => item.code === "ENV008");
    expect(hit?.host).toBe("npm.internal.example");
    expect(hit?.severity).toBe("warning");
    expect(hit?.botfault.subcause).toBe("network");
  });
});
