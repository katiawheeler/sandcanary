import { randomBytes } from "node:crypto";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import net from "node:net";
import { dirname, join, relative, sep } from "node:path";
import { detectStack } from "../config/detect.js";
import type { Config, Vendor } from "../config/schema.js";
import { analyze, judge } from "../analyze/findings.js";
import { aggregateHosts } from "../analyze/hosts.js";
import { versionMismatch } from "../analyze/rules/env003.js";
import { staticFindings } from "../check/static.js";
import { suggestHosts } from "../generate/suggest.js";
import { gitInfo } from "../git.js";
import type { CommandRun, Finding, Report, ReportCommand } from "../model.js";
import { snapshotStaleWarning, copilotRecommendedEntries, loadCopilotSnapshot } from "../profiles/copilot.js";
import { policyFor, type TargetPolicy } from "../profiles/policy.js";
import type { ProxyControl } from "./proxy.js";
import { ASSUMPTIONS } from "../profiles/types.js";
import { runCommandList } from "./phases.js";
import { DockerUnavailable, runRuntime, runtimeAvailable, workContainerArgs } from "./docker.js";
import { VERSION } from "../version.js";

const PROXY_IMAGE = "node:20-bookworm";
const PROXY_PORT = 8877;

export interface RehearsalOptions {
  root: string;
  config: Config;
  keep: boolean;
  offlineStub: boolean;
  signals: boolean;
  proxyBundle: string;
  collapse?: boolean;
  onWorkContainer?: (runtime: string, container: string) => Promise<void>;
}

export interface RehearsalResult {
  report: Report;
  exitCode: number;
  notes: string[];
}

const cleaners = new Set<() => Promise<void>>();
let signalsInstalled = false;

export function installSignalHandlers(): void {
  if (signalsInstalled) return;
  signalsInstalled = true;
  const onSignal = () => {
    void Promise.all([...cleaners].map((clean) => clean())).finally(() => {
      process.exit(130);
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
}

export async function rehearse(options: RehearsalOptions): Promise<RehearsalResult> {
  const runtime = options.config.rehearse.runtime;
  if (!(await runtimeAvailable(runtime))) throw new DockerUnavailable(runtime);
  if (!existsSync(options.proxyBundle)) {
    throw new Error("The sandcanary proxy bundle is missing. Run npm run build.");
  }
  const id = randomBytes(4).toString("hex");
  const notes: string[] = [];
  const temp = await mkdtemp(join(tmpdir(), `sandcanary-${id}-`));
  const resources: string[] = [];
  const network = `sandcanary-${id}`;
  let snapshot: string | null = null;
  const cleanup = async () => {
    if (options.keep) return;
    for (const name of resources) {
      await runRuntime(runtime, ["rm", "-f", name]).catch(() => undefined);
    }
    if (snapshot) await runRuntime(runtime, ["rmi", "-f", snapshot]).catch(() => undefined);
    await runRuntime(runtime, ["network", "rm", network]).catch(() => undefined);
    await rm(temp, { recursive: true, force: true }).catch(() => undefined);
  };
  cleaners.add(cleanup);
  if (options.signals) installSignalHandlers();
  try {
    const digest = await ensureImage(runtime, options.config.rehearse.image);
    await ensureImage(runtime, PROXY_IMAGE);
    const created = await runRuntime(runtime, ["network", "create", "--internal", "--label", `sandcanary-run=${id}`, network]);
    if (created.code !== 0) throw new Error(created.stderr || "Could not create the internal network.");
    const logDir = join(temp, "proxy");
    mkdirSync(logDir, { recursive: true });
    const controlPath = join(logDir, "control.json");
    const logPath = join(logDir, "events.jsonl");
    writeControl(controlPath, { mode: "record", entries: [], never: options.config.network.never_allow, offlineStub: options.offlineStub });
    const proxyName = `sandcanary-proxy-${id}`;
    resources.push(proxyName);
    const proxyRun = await runRuntime(runtime, [
      "run",
      "-d",
      "--name",
      proxyName,
      "--label",
      `sandcanary-run=${id}`,
      "--network",
      "bridge",
      "-v",
      `${dirname(options.proxyBundle)}:/opt/sandcanary:ro`,
      "-v",
      `${logDir}:/var/log/sandcanary`,
      "-e",
      "SANDCANARY_CONTROL=/var/log/sandcanary/control.json",
      "-e",
      "SANDCANARY_LOG=/var/log/sandcanary/events.jsonl",
      "-e",
      `SANDCANARY_PORT=${PROXY_PORT}`,
      "--entrypoint",
      "node",
      PROXY_IMAGE,
      "/opt/sandcanary/index.js",
    ]);
    if (proxyRun.code !== 0) throw new Error(proxyRun.stderr || "Could not start the proxy.");
    const connected = await runRuntime(runtime, ["network", "connect", network, proxyName]);
    if (connected.code !== 0) throw new Error(connected.stderr || "Could not attach the proxy to the internal network.");
    const ips = await networkIps(runtime, proxyName);
    const bridgeIp = ips.bridge;
    const internalIp = ips.internal(network);
    if (!bridgeIp || !internalIp) throw new Error("The proxy container did not get a network address.");
    await waitForPort(bridgeIp, PROXY_PORT, 20_000);
    const env = proxyEnv(internalIp, PROXY_PORT);
    const workName = `sandcanary-work-${id}`;
    resources.push(workName);
    await startWork(runtime, {
      name: workName,
      runId: id,
      image: options.config.rehearse.image,
      network,
      user: options.config.rehearse.user,
      cpus: options.config.rehearse.limits.cpus,
      memory: options.config.rehearse.limits.memory,
      pids: options.config.rehearse.limits.pids,
      env,
    });
    const stage = join(temp, "repo");
    await stageRepo(options.root, stage);
    await runRuntime(runtime, ["exec", "-u", "root", workName, "mkdir", "-p", "/work"]);
    const copied = await runRuntime(runtime, ["cp", `${stage}/.`, `${workName}:/work`]);
    if (copied.code !== 0) throw new Error(copied.stderr || "Could not copy the repo into the container.");
    if (options.config.rehearse.user !== "root") {
      await runRuntime(runtime, ["exec", "-u", "root", workName, "chmod", "-R", "a+rwX", "/work"]);
    }
    if (options.onWorkContainer) await options.onWorkContainer(runtime, workName);
    const detected = detectStack(options.root, options.config);
    const deadline = Date.now() + parseMs(options.config.rehearse.limits.total_timeout);
    const runs: CommandRun[] = [];
    const probe = await runCommandList({
      runtime,
      container: workName,
      commands: [{ name: "toolchain", run: versionScript() }],
      phase: "setup",
      pass: "open",
      target: null,
      commandTimeout: "30s",
      deadline,
      logPath,
      stopOnFailure: false,
    });
    const extra = versionFindings(detected, probe[0]?.output ?? "");
    runs.push(
      ...(await runCommandList({
        runtime,
        container: workName,
        commands: options.config.commands.setup,
        phase: "setup",
        pass: "open",
        target: null,
        commandTimeout: options.config.rehearse.limits.command_timeout,
        deadline,
        logPath,
        stopOnFailure: true,
      })),
    );
    snapshot = `sandcanary-snap:${id}`;
    const committed = await runRuntime(runtime, ["commit", workName, snapshot]);
    if (committed.code !== 0) throw new Error(committed.stderr || "Could not snapshot the setup container.");
    const setupOk = runs.filter((run) => run.phase === "setup").every((run) => run.exit === (run.expect_exit ?? 0) && !run.timed_out);
    let idempotency: { ran: boolean; failed: boolean; changed: boolean; output: string } | null = null;
    if (setupOk && options.config.commands.setup.length > 0) {
      const idemName = `sandcanary-idem-${id}`;
      resources.push(idemName);
      await startWork(runtime, {
        name: idemName,
        runId: id,
        image: snapshot,
        network,
        user: options.config.rehearse.user,
        cpus: options.config.rehearse.limits.cpus,
        memory: options.config.rehearse.limits.memory,
        pids: options.config.rehearse.limits.pids,
        env,
      });
      const before = await porcelain(runtime, idemName);
      const second = await runCommandList({
        runtime,
        container: idemName,
        commands: options.config.commands.setup,
        phase: "setup",
        pass: "idempotency",
        target: null,
        commandTimeout: options.config.rehearse.limits.command_timeout,
        deadline,
        logPath,
        stopOnFailure: false,
      });
      runs.push(...second);
      const after = await porcelain(runtime, idemName);
      idempotency = {
        ran: true,
        failed: second.some((run) => run.exit !== (run.expect_exit ?? 0) || run.timed_out),
        changed: before !== null && after !== null && before !== after,
        output: second.map((run) => run.output).join("\n"),
      };
    }
    const openName = `sandcanary-open-${id}`;
    resources.push(openName);
    await startWork(runtime, {
      name: openName,
      runId: id,
      image: snapshot,
      network,
      user: options.config.rehearse.user,
      cpus: options.config.rehearse.limits.cpus,
      memory: options.config.rehearse.limits.memory,
      pids: options.config.rehearse.limits.pids,
      env,
    });
    writeControl(controlPath, { mode: "record", entries: [], never: options.config.network.never_allow, offlineStub: options.offlineStub });
    runs.push(
      ...(await runCommandList({
        runtime,
        container: openName,
        commands: options.config.commands.agent,
        phase: "agent",
        pass: "open",
        target: null,
        commandTimeout: options.config.rehearse.limits.command_timeout,
        deadline,
        logPath,
        stopOnFailure: false,
      })),
    );
    for (const target of options.config.targets) {
      const policy = policyFor(options.config, target);
      writeControl(controlPath, controlFor(policy, options.offlineStub));
      const name = `sandcanary-${target}-${id}`;
      resources.push(name);
      await startWork(runtime, {
        name,
        runId: id,
        image: snapshot,
        network,
        user: options.config.rehearse.user,
        cpus: options.config.rehearse.limits.cpus,
        memory: options.config.rehearse.limits.memory,
        pids: options.config.rehearse.limits.pids,
        env,
      });
      runs.push(
        ...(await runCommandList({
          runtime,
          container: name,
          commands: options.config.commands.agent,
          phase: "agent",
          pass: "enforce",
          target,
          commandTimeout: options.config.rehearse.limits.command_timeout,
          deadline,
          logPath,
          stopOnFailure: false,
        })),
      );
    }
    const preliminaryHosts = aggregateHosts(runs, options.config);
    const preliminary = analyze({
      runs,
      secrets: options.config.secrets.declared,
      idempotency,
      extra: [...staticFindings(options.root, options.config), ...extra],
    });
    const verified: Record<string, boolean> = {};
    if (options.config.rehearse.verify && setupOk) {
      for (const target of options.config.targets) {
        const recommended =
          target === "copilot" && options.config.profiles.copilot.recommended_allowlist ? copilotRecommendedEntries() : [];
        const suggestion = suggestHosts({
          target,
          hosts: preliminaryHosts,
          findings: preliminary,
          config: options.config,
          recommended,
          collapse: options.collapse ?? options.config.network.collapse_subdomains,
        });
        const policy = policyFor(
          options.config,
          target,
          suggestion.suggested.map((item) => item.host),
        );
        writeControl(controlPath, controlFor(policy, options.offlineStub));
        const name = `sandcanary-verify-${target}-${id}`;
        resources.push(name);
        await startWork(runtime, {
          name,
          runId: id,
          image: snapshot,
          network,
          user: options.config.rehearse.user,
          cpus: options.config.rehearse.limits.cpus,
          memory: options.config.rehearse.limits.memory,
          pids: options.config.rehearse.limits.pids,
          env,
        });
        const verifyRuns = await runCommandList({
          runtime,
          container: name,
          commands: options.config.commands.agent,
          phase: "agent",
          pass: "verify",
          target,
          commandTimeout: options.config.rehearse.limits.command_timeout,
          deadline,
          logPath,
          stopOnFailure: false,
        });
        runs.push(...verifyRuns);
        verified[target] = verifyPassed(runs, target);
      }
    } else {
      for (const target of options.config.targets) verified[target] = false;
    }
    const hosts = aggregateHosts(runs, options.config);
    const judged = judge(
      analyze({
        runs,
        secrets: options.config.secrets.declared,
        idempotency,
        extra: [...staticFindings(options.root, options.config), ...extra],
      }),
      options.config.targets,
      options.config.policy,
    );
    const info = await gitInfo(options.root);
    const warnings: string[] = [];
    if (options.config.targets.includes("copilot")) {
      const stale = snapshotStaleWarning(loadCopilotSnapshot(), new Date());
      if (stale) warnings.push(stale);
    }
    const report: Report = {
      schema: "sandcanary/v1",
      tool_version: VERSION,
      repo: info.repo,
      head_sha: info.sha,
      ts: new Date().toISOString(),
      fidelity: "proxy",
      targets: options.config.targets,
      commands: runs.filter((run) => run.name !== "toolchain").map(toCommand),
      hosts,
      findings: judged.findings,
      verdict: judged.verdict,
      verified,
      assumptions: ASSUMPTIONS.filter(
        (item) => item.target === "all" || options.config.targets.includes(item.target as Vendor),
      ),
      warnings,
      sandbox: {
        image: options.config.rehearse.image,
        image_digest: digest,
        user: options.config.rehearse.user,
        offline_stub: options.offlineStub,
      },
    };
    if (options.keep) {
      notes.push(`Left containers and network ${network} in place because --keep was set.`);
      notes.push(`Proxy log: ${logPath}`);
    }
    return { report, exitCode: judged.exitCode, notes };
  } finally {
    cleaners.delete(cleanup);
    await cleanup();
  }
}

function verifyPassed(runs: readonly CommandRun[], target: string): boolean {
  const opened = runs.filter((run) => run.phase === "agent" && run.pass === "open" && !run.optional);
  const checks = opened.filter((run) => run.exit === (run.expect_exit ?? 0) && !run.timed_out);
  return checks.every((run) => {
    const again = runs.find((item) => item.pass === "verify" && item.target === target && item.name === run.name);
    return Boolean(again && again.exit === (run.expect_exit ?? 0) && !again.timed_out);
  });
}

function versionFindings(detected: ReturnType<typeof detectStack>, output: string): Finding[] {
  if (!detected.stacks.includes("node") || !detected.nodeVersion) return [];
  const line = output
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith("node:"));
  const found = line?.slice("node:".length).trim() || "missing";
  const mismatch = versionMismatch("node", detected.nodeVersion, found === "missing" ? null : found);
  return mismatch ? [mismatch] : [];
}

function versionScript(): string {
  return "printf 'node:%s\\n' \"$(node -v 2>/dev/null || echo missing)\"";
}

function toCommand(run: CommandRun): ReportCommand {
  return {
    phase: run.phase,
    pass: run.pass,
    target: run.target ?? undefined,
    name: run.name,
    run: run.run,
    exit: run.exit,
    inferred: run.inferred,
    duration_s: run.duration_s,
    optional: run.optional || undefined,
  };
}

function controlFor(policy: TargetPolicy, offlineStub: boolean): ProxyControl {
  if (policy.mode === "allow-all") {
    return { mode: "record", entries: [], never: policy.never.map((entry) => entry.raw), offlineStub };
  }
  return {
    mode: "enforce",
    entries: policy.entries.map((entry) => entry.raw),
    never: policy.never.map((entry) => entry.raw),
    recommended: policy.recommended.map((entry) => entry.raw),
    offlineStub,
  };
}

function writeControl(path: string, control: ProxyControl): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(control));
  renameSync(tmp, path);
}

function proxyEnv(ip: string, port: number): Record<string, string> {
  const url = `http://${ip}:${port}`;
  const noProxy = "localhost,127.0.0.1,::1";
  return {
    CI: "1",
    DEBIAN_FRONTEND: "noninteractive",
    GIT_TERMINAL_PROMPT: "0",
    HOME: "/root",
    HTTP_PROXY: url,
    HTTPS_PROXY: url,
    ALL_PROXY: url,
    NO_PROXY: noProxy,
    http_proxy: url,
    https_proxy: url,
    all_proxy: url,
    no_proxy: noProxy,
  };
}

async function startWork(runtime: string, input: Parameters<typeof workContainerArgs>[0]): Promise<void> {
  const result = await runRuntime(runtime, workContainerArgs(input));
  if (result.code !== 0) throw new Error(result.stderr || `Could not start ${input.name}.`);
}

async function ensureImage(runtime: string, image: string): Promise<string | null> {
  const pull = await runRuntime(runtime, ["pull", image], { timeoutMs: 180_000 });
  if (pull.code !== 0) {
    const inspect = await runRuntime(runtime, ["image", "inspect", image]);
    if (inspect.code !== 0) throw new Error(`Could not pull ${image}. ${pull.stderr}`);
  }
  const digest = await runRuntime(runtime, ["image", "inspect", "--format", "{{index .RepoDigests 0}}", image]);
  const value = digest.stdout.trim();
  if (!value || value === "<no value>") return null;
  return value;
}

async function networkIps(
  runtime: string,
  container: string,
): Promise<{ bridge: string | null; internal: (name: string) => string | null }> {
  const result = await runRuntime(runtime, ["inspect", "-f", "{{json .NetworkSettings.Networks}}", container]);
  if (result.code !== 0) throw new Error(result.stderr || "Could not inspect the proxy network.");
  const networks = JSON.parse(result.stdout) as Record<string, { IPAddress?: string }>;
  const ip = (name: string) => networks[name]?.IPAddress || null;
  return { bridge: ip("bridge"), internal: ip };
}

async function waitForPort(host: string, port: number, timeoutMs: number): Promise<void> {
  const start = Date.now();
  for (;;) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = net.connect(port, host, () => {
        socket.end();
        resolve(true);
      });
      socket.setTimeout(1000);
      socket.on("timeout", () => {
        socket.destroy();
        resolve(false);
      });
      socket.on("error", () => resolve(false));
    });
    if (open) return;
    if (Date.now() - start > timeoutMs) throw new Error(`Proxy did not listen on ${host}:${port}.`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

async function stageRepo(root: string, dest: string): Promise<void> {
  await cp(root, dest, {
    recursive: true,
    filter: (src) => {
      const rel = relative(root, src);
      if (!rel) return true;
      const parts = rel.split(sep);
      if (parts.includes("node_modules")) return false;
      if (parts[0] === ".sandcanary") return false;
      return true;
    },
  });
}

async function porcelain(runtime: string, container: string): Promise<string | null> {
  const result = await runRuntime(runtime, ["exec", "-w", "/work", container, "git", "status", "--porcelain"]);
  if (result.code !== 0) return null;
  return result.stdout.trim();
}

function parseMs(value: string): number {
  const match = /^(\d+)\s*(ms|s|m|h)$/.exec(value.trim());
  if (!match) return 40 * 60_000;
  const amount = Number(match[1]);
  if (match[2] === "ms") return amount;
  if (match[2] === "s") return amount * 1000;
  if (match[2] === "m") return amount * 60_000;
  return amount * 3_600_000;
}
