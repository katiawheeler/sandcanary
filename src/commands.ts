import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { detectStack } from "./config/detect.js";
import { renderConfig } from "./config/init.js";
import { loadConfig, parseConfigDocument } from "./config/load.js";
import { ConfigError, commandsAreEmpty, parseConfig, type Config } from "./config/schema.js";
import { analyze, judge } from "./analyze/findings.js";
import { staticFindings } from "./check/static.js";
import { renderCopilotAllowlist } from "./generate/copilot-allowlist.js";
import { renderCopilotSetupSteps } from "./generate/copilot-setup-steps.js";
import { renderCursorEnvironment } from "./generate/cursor-environment.js";
import { renderCursorNetwork } from "./generate/cursor-network.js";
import { writeGenerated, type GeneratedFile } from "./generate/write.js";
import { gitInfo } from "./git.js";
import type { Report } from "./model.js";
import { resolveProxyBundle } from "./paths.js";
import { compareHasDrift, compareReports, type ProbeReport } from "./probe/compare.js";
import { emitProbeScript, probePlan, probePrompt, runProbe } from "./probe/probe.js";
import { renderMarkdown } from "./report/markdown.js";
import { DockerUnavailable } from "./rehearse/docker.js";
import { rehearse } from "./rehearse/runner.js";
import { ASSUMPTIONS } from "./profiles/types.js";
import { VERSION } from "./version.js";

const USAGE = `sandcanary ${VERSION}

sandcanary init                    # detect stack, write .github/sandcanary.yml
sandcanary check                   # static lint of existing agent env files. No Docker needed
sandcanary run [--target copilot,cursor] [--keep]
sandcanary generate [--write] [--force] [--collapse-subdomains]
sandcanary probe [--emit-script .sandcanary/probe.mjs] [--out probe.json]
sandcanary compare report.json probe.json
sandcanary probe-prompt

exit codes: 0 clean | 1 findings at or above fail_on | 2 usage or config error | 3 container runtime unavailable
`;

export async function main(argv: string[]): Promise<number> {
  let values: ReturnType<typeof parseArgs>["values"];
  let positionals: string[];
  try {
    const parsed = parseArgs({
      args: argv.slice(2),
      allowPositionals: true,
      options: {
        config: { type: "string" },
        target: { type: "string" },
        keep: { type: "boolean", default: false },
        "offline-stub": { type: "boolean", default: false },
        "fail-on": { type: "string" },
        write: { type: "boolean", default: false },
        force: { type: "boolean", default: false },
        "collapse-subdomains": { type: "boolean", default: false },
        "emit-script": { type: "string" },
        out: { type: "string" },
        help: { type: "boolean", default: false },
      },
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n${USAGE}`);
    return 2;
  }
  const command = positionals[0] ?? "help";
  const target = asString(values.target);
  const failOn = asString(values["fail-on"]);
  const emit = asString(values["emit-script"]);
  const out = asString(values.out);
  if (values.help || command === "help" || command === "--help") {
    process.stdout.write(USAGE);
    return 0;
  }
  try {
    const root = process.cwd();
    const configPath = join(root, asString(values.config) ?? ".github/sandcanary.yml");
    if (command === "init") return initCommand(root, configPath, values.force === true);
    if (command === "check") return checkCommand(root, configPath, target, failOn);
    if (command === "run") {
      return runCommand(root, configPath, {
        target,
        keep: values.keep === true,
        offlineStub: values["offline-stub"] === true,
        collapse: values["collapse-subdomains"] === true,
        signals: true,
        failOn,
      });
    }
    if (command === "generate") {
      return generateCommand(root, configPath, {
        target,
        write: values.write === true,
        force: values.force === true,
        collapse: values["collapse-subdomains"] === true,
      });
    }
    if (command === "probe") {
      return probeCommand(root, configPath, {
        emit,
        out,
      });
    }
    if (command === "probe-prompt") return promptCommand(root, configPath);
    if (command === "compare") return compareCommand(positionals[1], positionals[2]);
    process.stderr.write(`Unknown command "${command}".\n${USAGE}`);
    return 2;
  } catch (error) {
    return fail(error);
  }
}

export function fail(error: unknown): number {
  if (error instanceof DockerUnavailable) {
    process.stderr.write(`${error.message}\n`);
    return 3;
  }
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n`);
    return 2;
  }
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  return 2;
}

function initCommand(root: string, configPath: string, force: boolean): number {
  if (existsSync(configPath) && !force) {
    throw new ConfigError(`${configPath} already exists. Pass --force to overwrite it.`);
  }
  const config = parseConfig({ version: 1 });
  const detected = detectStack(root, config);
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, renderConfig(detected));
  process.stdout.write(`Wrote ${configPath}\n`);
  if (detected.stacks.length === 0) {
    process.stdout.write("No stack was detected. Edit commands before sandcanary run.\n");
  }
  return 0;
}

async function checkCommand(root: string, configPath: string, target: string | undefined, failOn?: string): Promise<number> {
  const config = withFailOn(withTarget(existsSync(configPath) ? loadConfig(configPath) : parseConfig({ version: 1 }), target), failOn);
  const findings = staticFindings(root, config);
  const judged = judge(findings, config.targets, config.policy);
  const info = await gitInfo(root);
  const report = baseReport(config, info, "static", judged.findings, judged.verdict);
  const written = writeReport(root, config, report, null);
  for (const line of written) process.stdout.write(`${line.note}\n`);
  printFindings(judged.findings);
  return judged.exitCode;
}

async function runCommand(
  root: string,
  configPath: string,
  options: { target?: string; keep: boolean; offlineStub: boolean; collapse: boolean; signals: boolean; failOn?: string },
): Promise<number> {
  if (!existsSync(configPath)) {
    throw new ConfigError(`Missing ${configPath}. Run sandcanary init first.`);
  }
  let config = withFailOn(withTarget(loadConfig(configPath), options.target), options.failOn);
  if (options.collapse) config = { ...config, network: { ...config.network, collapse_subdomains: true } };
  if (commandsAreEmpty(config)) {
    const detected = detectStack(root, config);
    config = {
      ...config,
      commands: { setup: detected.setup, agent: detected.agent },
    };
    process.stdout.write("No commands in the config. Using inferred commands for this run.\n");
  }
  const result = await rehearse({
    root,
    config,
    keep: options.keep,
    offlineStub: options.offlineStub,
    signals: options.signals,
    proxyBundle: resolveProxyBundle(),
    collapse: options.collapse,
  });
  const detected = detectStack(root, config);
  const files = generatedFiles(config, result.report, detected, options.collapse);
  const written = writeGenerated(root, config.outputs.dir, files, { write: false, force: false });
  for (const line of written) process.stdout.write(`${line.note}\n`);
  for (const note of result.notes) process.stdout.write(`${note}\n`);
  printFindings(result.report.findings);
  return result.exitCode;
}

function generateCommand(
  root: string,
  configPath: string,
  options: { target?: string; write: boolean; force: boolean; collapse: boolean },
): number {
  const config = withTarget(existsSync(configPath) ? loadConfig(configPath) : parseConfig({ version: 1 }), options.target);
  const report = readReport(join(root, config.outputs.dir, "report.json"));
  const detected = detectStack(root, config);
  const files = generatedFiles(config, report, detected, options.collapse);
  const written = writeGenerated(root, config.outputs.dir, files, { write: options.write, force: options.force });
  for (const line of written) process.stdout.write(`${line.note}\n`);
  if (!report) process.stdout.write("No rehearsal report found. Generated files omit host findings.\n");
  return 0;
}

async function probeCommand(
  root: string,
  configPath: string,
  options: { emit?: string; out?: string },
): Promise<number> {
  const config = existsSync(configPath) ? loadConfig(configPath) : parseConfig({ version: 1 });
  const report = readReport(join(root, config.outputs.dir, "report.json"));
  const plan = probePlan(config, report);
  if (options.emit) {
    mkdirSync(dirname(join(root, options.emit)), { recursive: true });
    emitProbeScript(join(root, options.emit), plan);
    process.stdout.write(`Wrote ${options.emit}\n`);
    return 0;
  }
  const probe = await runProbe(plan, options.out ? join(root, options.out) : null);
  if (!options.out) process.stdout.write(`${JSON.stringify(probe, null, 2)}\n`);
  else process.stdout.write(`Wrote ${options.out}\n`);
  return 0;
}

function promptCommand(root: string, configPath: string): number {
  const config = existsSync(configPath) ? loadConfig(configPath) : parseConfig({ version: 1 });
  const report = readReport(join(root, config.outputs.dir, "report.json"));
  process.stdout.write(`${probePrompt(probePlan(config, report))}\n`);
  return 0;
}

function compareCommand(reportPath: string | undefined, probePath: string | undefined): number {
  if (!reportPath || !probePath) throw new ConfigError("compare needs a report path and a probe path.");
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as Report;
  const probe = JSON.parse(readFileSync(probePath, "utf8")) as ProbeReport;
  const result = compareReports(report, probe);
  process.stdout.write(`${result.text}\n`);
  return compareHasDrift(result) ? 1 : 0;
}

function generatedFiles(config: Config, report: Report | null, detected: ReturnType<typeof detectStack>, collapse: boolean): GeneratedFile[] {
  const formats = new Set(config.outputs.formats);
  const findings = report?.findings ?? [];
  const hosts = report?.hosts ?? [];
  const sha = report?.head_sha ?? "unknown";
  const files: GeneratedFile[] = [];
  if (report && formats.has("report-json")) {
    files.push({ format: "report-json", filename: "report.json", body: `${JSON.stringify(report, null, 2)}\n`, repoPath: null });
  }
  if (report && formats.has("report-md")) {
    files.push({ format: "report-md", filename: "report.md", body: renderMarkdown(report), repoPath: null });
  }
  if (formats.has("copilot-allowlist")) {
    files.push({
      format: "copilot-allowlist",
      filename: "copilot-allowlist.txt",
      body: renderCopilotAllowlist({ sha, config, hosts, findings, collapse }),
      repoPath: null,
    });
  }
  if (formats.has("copilot-setup-steps")) {
    files.push({
      format: "copilot-setup-steps",
      filename: "copilot-setup-steps.yml",
      body: renderCopilotSetupSteps({ sha, config, detected, findings }),
      repoPath: ".github/workflows/copilot-setup-steps.yml",
    });
  }
  if (formats.has("cursor-environment")) {
    files.push({
      format: "cursor-environment",
      filename: "environment.json",
      body: renderCursorEnvironment(config.commands.setup, findings),
      repoPath: ".cursor/environment.json",
    });
  }
  if (formats.has("cursor-network")) {
    files.push({
      format: "cursor-network",
      filename: "cursor-network.md",
      body: renderCursorNetwork({ sha, config, hosts, findings, collapse }),
      repoPath: ".cursor/cursor-network.md",
    });
  }
  return files;
}

function writeReport(root: string, config: Config, report: Report, detected: ReturnType<typeof detectStack> | null) {
  return writeGenerated(root, config.outputs.dir, generatedFiles(config, report, detected ?? detectStack(root, config), false), {
    write: false,
    force: false,
  });
}

function baseReport(
  config: Config,
  info: { sha: string; repo: string },
  fidelity: Report["fidelity"],
  findings: Report["findings"],
  verdict: Report["verdict"],
): Report {
  return {
    schema: "sandcanary/v1",
    tool_version: VERSION,
    repo: info.repo,
    head_sha: info.sha,
    ts: new Date().toISOString(),
    fidelity,
    targets: config.targets,
    commands: [],
    hosts: [],
    findings,
    verdict,
    verified: Object.fromEntries(config.targets.map((target) => [target, false])),
    assumptions: ASSUMPTIONS.filter((item) => item.target === "all" || config.targets.includes(item.target as Config["targets"][number])),
    warnings: [],
    sandbox: { image: null, image_digest: null, user: null, offline_stub: false },
  };
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function withFailOn(config: Config, failOn: string | undefined): Config {
  if (!failOn) return config;
  if (failOn !== "error" && failOn !== "warning" && failOn !== "never") {
    throw new ConfigError(`fail-on must be error, warning, or never. Got "${failOn}".`);
  }
  return { ...config, policy: { ...config.policy, fail_on: failOn } };
}

function withTarget(config: Config, target: string | undefined): Config {
  if (!target) return config;
  const targets = parseConfig({ version: 1, targets: target.split(",").map((item) => item.trim()).filter(Boolean) }).targets;
  return { ...config, targets };
}

function readReport(path: string): Report | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as Report;
}

function printFindings(findings: Report["findings"]): void {
  if (findings.length === 0) {
    process.stdout.write("No findings.\n");
    return;
  }
  for (const item of findings) {
    const where = [item.target, item.command, item.host].filter(Boolean).join(" ");
    process.stdout.write(`${item.code} ${item.severity} ${item.name}${where ? ` ${where}` : ""}\n`);
  }
}

export function loadConfigText(text: string): Config {
  return parseConfigDocument(text);
}

export { analyze, judge, staticFindings };
