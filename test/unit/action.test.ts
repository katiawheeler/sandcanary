import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { executeAction, type ActionGitHub, type ActionIo, type Comment } from "../../src/action/run.js";

function io(): { io: ActionIo; failed: string[]; outputs: Record<string, string>; summary: () => string } {
  const state = { failed: [] as string[], outputs: {} as Record<string, string>, summary: "" };
  return {
    failed: state.failed,
    outputs: state.outputs,
    summary: () => state.summary,
    io: {
      info() {},
      warning() {},
      setOutput(name, value) {
        state.outputs[name] = value;
      },
      setFailed(message) {
        state.failed.push(message);
      },
      async summary(markdown) {
        state.summary = markdown;
      },
    },
  };
}

describe("action", () => {
  it("updates one sticky comment and skips forks", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "sandcanary-action-"));
    mkdirSync(join(cwd, ".sandcanary", "out"), { recursive: true });
    const report = {
      schema: "sandcanary/v1",
      tool_version: "0.1.0",
      repo: "katiawheeler/sandcanary",
      head_sha: "abc",
      ts: "2026-12-06T00:00:00Z",
      fidelity: "static",
      targets: ["copilot"],
      commands: [],
      hosts: [{ host: "wordpress.org", phase: "agent", count: 1, blocked_in: ["copilot"], covered_by: [] }],
      findings: [],
      verdict: { copilot: "fail" },
      verified: { copilot: false },
      assumptions: [],
      warnings: [],
      sandbox: { image: null, image_digest: null, user: null, offline_stub: false },
    };
    writeFileSync(join(cwd, ".sandcanary", "out", "report.json"), JSON.stringify(report));
    const comments: Comment[] = [{ id: 7, body: "<!-- sandcanary:sticky -->\nold" }];
    const github: ActionGitHub = {
      eventName: "pull_request",
      owner: "katiawheeler",
      repo: "sandcanary",
      token: "token",
      pullRequest: { number: 4, headRepo: "katiawheeler/sandcanary" },
      async listComments() {
        return comments;
      },
      async createComment() {
        throw new Error("should update");
      },
      async updateComment(id, body) {
        expect(id).toBe(7);
        expect(body.match(/sandcanary:sticky/g)?.length).toBe(1);
        comments[0] = { id, body };
      },
    };
    const core = io();
    await executeAction({
      cwd,
      command: "check",
      config: ".github/sandcanary.yml",
      failOn: "",
      keep: false,
      offlineStub: false,
      io: core.io,
      github,
      run: async () => 1,
    });
    expect(core.outputs.verdict).toBe("copilot=fail");
    expect(core.outputs["blocked-host-count"]).toBe("1");
    expect(core.summary()).toContain("Fidelity");
    expect(core.failed.length).toBe(1);
    expect(core.summary()).not.toContain("pull_request_target");

    const fork = io();
    let wrote = false;
    await executeAction({
      cwd,
      command: "check",
      config: ".github/sandcanary.yml",
      failOn: "",
      keep: false,
      offlineStub: false,
      io: fork.io,
      github: {
        ...github,
        token: "",
        pullRequest: { number: 4, headRepo: "other/sandcanary" },
        async createComment() {
          wrote = true;
        },
        async updateComment() {
          wrote = true;
        },
      },
      run: async () => 0,
    });
    expect(wrote).toBe(false);
  });
});
