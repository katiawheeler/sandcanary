import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../config/schema.js";
import type { Report } from "../model.js";
import { spawnCommand } from "../exec.js";
import { cursorMention } from "../version.js";
import { renderProbeScript } from "./template.js";
import type { ProbeReport } from "./compare.js";

export const DEFAULT_PROBE_TOOLS = [
  "node",
  "npm",
  "pnpm",
  "yarn",
  "python3",
  "pip",
  "go",
  "rustc",
  "cargo",
  "git",
  "docker",
  "curl",
];

export const DEFAULT_PROBE_HOSTS = [
  "github.com",
  "registry.npmjs.org",
  "pypi.org",
  "proxy.golang.org",
  "crates.io",
  "rubygems.org",
];

export function probePlan(config: Config, report: Report | null): { tools: string[]; hosts: string[] } {
  const tools = [...new Set([...DEFAULT_PROBE_TOOLS, ...config.probe.tools])];
  const learned = report?.hosts.map((host) => host.host) ?? [];
  const hosts = [...new Set([...learned, ...config.probe.hosts, ...DEFAULT_PROBE_HOSTS])];
  return { tools, hosts };
}

export function emitProbeScript(path: string, plan: { tools: string[]; hosts: string[] }): void {
  writeFileSync(path, renderProbeScript(plan), { mode: 0o755 });
}

export async function runProbe(plan: { tools: string[]; hosts: string[] }, outPath: string | null): Promise<ProbeReport> {
  const dir = mkdtempSync(join(tmpdir(), "sandcanary-probe-"));
  const script = join(dir, "probe.mjs");
  emitProbeScript(script, plan);
  const args = [script];
  if (outPath) args.push("--out", outPath);
  const result = await spawnCommand("node", args, { timeoutMs: 60_000 });
  if (result.code !== 0) {
    throw new Error(result.stderr || "The probe script failed.");
  }
  const body = outPath ? (await import("node:fs")).readFileSync(outPath, "utf8") : result.stdout;
  return JSON.parse(body) as ProbeReport;
}

export function probePrompt(plan: { tools: string[]; hosts: string[] }, now = new Date()): string {
  const mention = cursorMention(now);
  return [
    "Run the sandcanary probe in this agent session and paste the JSON back.",
    "The script is already in the repo or was printed by `sandcanary probe --emit-script`.",
    "It records tool versions, environment variable names, and whether a few hosts resolve.",
    "It does not read secrets, file contents, or environment values, and it does not send the JSON anywhere.",
    `If you were summoned with a GitHub mention, the current Cursor mention is ${mention}.`,
    `Hosts: ${plan.hosts.join(", ")}`,
    "Write the JSON to the pull request body or a comment. Do not run this during Copilot setup steps; that phase is before the firewall, so reachability there is not the agent phase.",
  ].join("\n");
}
