import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Report } from "../model.js";
import { renderMarkdown, renderSummary } from "../report/markdown.js";

const MARKER = "<!-- sandcanary:sticky -->";

export interface ActionIo {
  info(message: string): void;
  warning(message: string): void;
  setOutput(name: string, value: string): void;
  setFailed(message: string): void;
  summary(markdown: string): Promise<void>;
}

export interface Comment {
  id: number;
  body: string;
}

export interface ActionGitHub {
  eventName: string;
  owner: string;
  repo: string;
  token: string;
  pullRequest: { number: number; headRepo: string | null } | null;
  listComments(number: number): Promise<Comment[]>;
  createComment(number: number, body: string): Promise<void>;
  updateComment(id: number, body: string): Promise<void>;
}

export async function executeAction(input: {
  cwd: string;
  command: string;
  config: string;
  failOn: string;
  keep: boolean;
  offlineStub: boolean;
  io: ActionIo;
  github: ActionGitHub;
  run?: (args: string[], cwd: string) => Promise<number>;
}): Promise<void> {
  const command = input.command || "run";
  if (!["check", "run", "generate"].includes(command)) {
    input.io.setFailed(`Unknown command "${command}". Use check, run, or generate.`);
    return;
  }
  const args = [command, "--config", input.config];
  if (input.failOn) args.push("--fail-on", input.failOn);
  if (input.keep) args.push("--keep");
  if (input.offlineStub) args.push("--offline-stub");
  const code = await (input.run ?? spawnCli)(args, input.cwd);
  const reportPath = join(input.cwd, outputDir(input.cwd, input.config), "report.json");
  const report = existsSync(reportPath) ? (JSON.parse(readFileSync(reportPath, "utf8")) as Report) : null;
  if (report) {
    await input.io.summary(renderMarkdown(report));
    input.io.setOutput("report-path", reportPath);
    input.io.setOutput(
      "verdict",
      report.targets.map((target) => `${target}=${report.verdict[target] ?? "pass"}`).join(","),
    );
    const blocked = new Set(report.hosts.filter((host) => host.blocked_in.length > 0).map((host) => host.host));
    input.io.setOutput("blocked-host-count", String(blocked.size));
    await comment(input, renderSummary(report));
  } else {
    input.io.setOutput("report-path", "");
    input.io.setOutput("verdict", "");
    input.io.setOutput("blocked-host-count", "0");
  }
  if (code === 3) input.io.setFailed("Container runtime is unavailable. sandcanary check still works without Docker.");
  else if (code === 2) input.io.setFailed("sandcanary could not run because the config or arguments were invalid.");
  else if (code === 1) input.io.setFailed("sandcanary found problems at or above fail_on.");
  else if (code !== 0) input.io.setFailed(`sandcanary exited ${code}.`);
}

async function comment(
  input: { github: ActionGitHub; io: ActionIo },
  body: string,
): Promise<void> {
  const github = input.github;
  if (github.eventName !== "pull_request") return;
  if (!github.token) {
    input.io.info("No token. Skipping the pull request comment.");
    return;
  }
  const pull = github.pullRequest;
  if (!pull) return;
  const full = `${github.owner}/${github.repo}`;
  if (!pull.headRepo || pull.headRepo !== full) {
    input.io.info("Skipping the comment on a fork pull request.");
    return;
  }
  const comments = await github.listComments(pull.number);
  const existing = comments.find((item) => item.body.includes(MARKER));
  if (existing) await github.updateComment(existing.id, body);
  else await github.createComment(pull.number, body);
}

function spawnCli(args: string[], cwd: string): Promise<number> {
  const cli = resolveCli();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
}

export function resolveCli(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, "cli", "index.js"), join(here, "..", "cli", "index.js"), join(process.cwd(), "dist", "cli", "index.js")];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("sandcanary CLI bundle is missing. Run npm run build.");
}

function outputDir(cwd: string, configPath: string): string {
  const path = join(cwd, configPath);
  if (!existsSync(path)) return ".sandcanary/out";
  const text = readFileSync(path, "utf8");
  const match = /^\s*dir:\s*(\S+)\s*$/m.exec(text);
  return match?.[1] ?? ".sandcanary/out";
}
