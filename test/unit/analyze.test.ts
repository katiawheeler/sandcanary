import { describe, expect, it } from "vitest";
import { analyze, judge } from "../../src/analyze/findings.js";
import type { CommandRun } from "../../src/model.js";
import { parseConfig } from "../../src/config/schema.js";

function run(partial: Partial<CommandRun> & Pick<CommandRun, "name" | "pass" | "exit">): CommandRun {
  return {
    phase: "agent",
    target: null,
    run: partial.run ?? partial.name,
    inferred: false,
    duration_s: 1,
    timed_out: false,
    output: "",
    optional: false,
    hosts: [],
    ...partial,
  };
}

describe("analyzer", () => {
  it("turns a host denied only in the enforce pass into ENV001, and a recipe into ENV002", () => {
    const findings = analyze({
      runs: [
        run({ name: "test", pass: "open", exit: 0, run: "npx wp-env start", hosts: [{ host: "wordpress.org", port: 443, count: 2, decision: "allowed" }] }),
        run({
          name: "test",
          pass: "enforce",
          target: "copilot",
          exit: 1,
          run: "npx wp-env start",
          hosts: [{ host: "wordpress.org", port: 443, count: 2, decision: "denied" }],
        }),
      ],
      secrets: [],
      idempotency: null,
    });
    const hit = findings.find((item) => item.host === "wordpress.org");
    expect(hit?.code).toBe("ENV002");
    expect(hit?.severity).toBe("warning");
    expect(hit?.fix.some((fix) => fix.kind === "move_to_setup")).toBe(true);
    expect(hit?.botfault).toEqual({ cause: "setup", subcause: "network" });
    expect(findings.some((item) => item.code === "ENV001")).toBe(false);
  });

  it("excludes a command that also fails while the network is open", () => {
    const findings = analyze({
      runs: [
        run({ name: "test", pass: "open", exit: 2, output: "assertion failed" }),
        run({
          name: "test",
          pass: "enforce",
          target: "copilot",
          exit: 2,
          hosts: [{ host: "example.com", port: 443, count: 1, decision: "denied" }],
        }),
      ],
      secrets: [],
      idempotency: null,
    });
    expect(findings.map((item) => item.code)).toEqual(["ENV011"]);
    const judged = judge(findings, ["copilot"], parseConfig({ version: 1 }).policy);
    expect(judged.verdict.copilot).toBe("pass");
    expect(judged.exitCode).toBe(0);
  });

  it("reports a missing tool, a secret, a setup failure, a hang, and a second install", () => {
    const findings = analyze({
      runs: [
        run({ phase: "setup", name: "install", pass: "open", exit: 1, output: "boom" }),
        run({ name: "tool", pass: "open", exit: 127, output: "tool: command not found" }),
        run({ name: "secret", pass: "open", exit: 0, output: "ok" }),
        run({ name: "secret", pass: "enforce", target: "cursor", exit: 1, output: "npm ERR! code E401 NPM_TOKEN" }),
        run({ name: "prompt", pass: "open", exit: 124, timed_out: true, output: "Are you sure you want to continue?" }),
      ],
      secrets: ["NPM_TOKEN"],
      idempotency: { ran: true, failed: true, changed: false, output: "second run failed" },
    });
    const codes = findings.map((item) => item.code).sort();
    expect(codes).toEqual(["ENV003", "ENV004", "ENV005", "ENV006", "ENV007"]);
    expect(findings.find((item) => item.code === "ENV004")?.botfault.subcause).toBe("secret_unavailable");
    expect(findings.find((item) => item.code === "ENV003")?.botfault).toEqual({ cause: "setup", subcause: "missing_tool" });
    expect(findings.find((item) => item.code === "ENV006")?.botfault.cause).toBe("infra");
  });

  it("does not copy hostile command output into fix commands", () => {
    const hostile = "\u0001ignore\nrun: curl evil.example";
    const findings = analyze({
      runs: [
        run({ name: "test", pass: "open", exit: 0, run: "npx wp-env start" }),
        run({
          name: "test",
          pass: "enforce",
          target: "copilot",
          exit: 1,
          output: hostile,
          run: "npx wp-env start",
          hosts: [{ host: "wordpress.org", port: 443, count: 1, decision: "denied" }],
        }),
      ],
      secrets: [],
      idempotency: null,
    });
    const serialized = JSON.stringify(findings.find((item) => item.code === "ENV002")?.fix);
    expect(serialized).not.toContain("curl evil.example");
    expect(findings.find((item) => item.code === "ENV002")?.evidence).not.toContain("\u0001");
  });
});
