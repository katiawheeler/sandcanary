import { spawn } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/load.js";
import type { Finding } from "../../src/model.js";
import { runRuntime, runtimeAvailable } from "../../src/rehearse/docker.js";
import { rehearse } from "../../src/rehearse/runner.js";

const runtime = "docker";
const proxyBundle = join(process.cwd(), "dist", "proxy", "index.js");
const docker = await runtimeAvailable(runtime);
const ready = docker && existsSync(proxyBundle);
const dirs: string[] = [];

async function fixture(name: string): Promise<string> {
  const dest = await mkdtemp(join(tmpdir(), `sandcanary-${name}-`));
  dirs.push(dest);
  await cp(join("test", "fixtures", name), dest, { recursive: true });
  await cp(join("test", "fixtures", "lib", "fetch.sh"), join(dest, "fetch.sh"));
  return dest;
}

function codes(findings: readonly Finding[]): string[] {
  return [...new Set(findings.map((item) => item.code))].sort();
}

async function run(name: string, hook?: (runtime: string, container: string) => Promise<void>) {
  const root = await fixture(name);
  const config = loadConfig(join(root, ".github", "sandcanary.yml"));
  return rehearse({
    root,
    config,
    keep: false,
    offlineStub: true,
    signals: false,
    proxyBundle,
    onWorkContainer: hook,
  });
}

describe.skipIf(!ready)("rehearsal", () => {
  afterAll(async () => {
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
    const listed = await runRuntime(runtime, ["ps", "-aq", "--filter", "label=sandcanary-run"]);
    const ids = listed.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
    if (ids.length > 0) await runRuntime(runtime, ["rm", "-f", ...ids]);
  });

  it("reports ENV002 when corepack is blocked and the recommended list is off", async () => {
    const result = await run("corepack");
    expect(codes(result.report.findings)).toContain("ENV002");
    expect(result.report.findings.some((item) => item.code === "ENV001")).toBe(false);
    expect(result.report.hosts.some((host) => host.host === "registry.npmjs.org")).toBe(true);
  });

  it("reports ENV002 for wordpress.org even with the recommended list", async () => {
    const result = await run("wp-env");
    const hit = result.report.findings.find((item) => item.host === "wordpress.org");
    expect(hit?.code).toBe("ENV002");
    expect(hit?.fix.some((fix) => fix.kind === "move_to_setup")).toBe(true);
  });

  it("attributes a setup-phase download and does not block the agent", async () => {
    const result = await run("flutter-setup");
    expect(result.report.findings.some((item) => item.code === "ENV001" || item.code === "ENV002")).toBe(false);
    const flutter = result.report.hosts.filter((host) => host.host === "storage.googleapis.com");
    expect(flutter.some((host) => host.phase === "setup")).toBe(true);
    expect(flutter.some((host) => host.phase === "agent")).toBe(false);
    expect(result.report.verdict.copilot).toBe("pass");
  });

  it("reports ENV001 for a postinstall host and keeps host env out of the sandbox", async () => {
    process.env.SANDCANARY_SENTINEL = "sentinel-value";
    const result = await run("postinstall", async (rt, container) => {
      const env = await runRuntime(rt, ["exec", container, "printenv"]);
      expect(env.stdout).not.toContain("sentinel-value");
      const mounts = await runRuntime(rt, ["inspect", "-f", "{{json .Mounts}}", container]);
      expect(mounts.stdout.trim()).toBe("[]");
      const caps = await runRuntime(rt, ["inspect", "-f", "{{json .HostConfig.CapDrop}}", container]);
      expect(caps.stdout).toContain("ALL");
    });
    delete process.env.SANDCANARY_SENTINEL;
    expect(result.report.findings.filter((item) => item.code === "ENV001").map((item) => item.target).sort()).toEqual([
      "copilot",
      "cursor",
    ]);
  });

  it("reports a missing tool as ENV003", async () => {
    const result = await run("missing-tool");
    expect(codes(result.report.findings)).toContain("ENV003");
    expect(result.report.findings.some((item) => item.code === "ENV011")).toBe(false);
  });

  it("reports a declared secret as ENV004", async () => {
    const result = await run("secret");
    expect(codes(result.report.findings)).toContain("ENV004");
    expect(result.report.findings.find((item) => item.code === "ENV004")?.botfault.subcause).toBe("secret_unavailable");
  });

  it("reports a second setup run as ENV007", async () => {
    const result = await run("non-idempotent");
    expect(codes(result.report.findings)).toContain("ENV007");
  });

  it("reports a closed-stdin hang as ENV006", async () => {
    const result = await run("hang");
    expect(codes(result.report.findings)).toContain("ENV006");
    expect(result.report.findings.some((item) => item.code === "ENV011")).toBe(false);
  });

  it("keeps a baseline failure out of the verdict", async () => {
    const result = await run("baseline");
    expect(codes(result.report.findings)).toEqual(["ENV011"]);
    expect(result.report.verdict.copilot).toBe("pass");
    expect(result.exitCode).toBe(0);
  });

  it("stops setup at the first failure and names the skipped step", async () => {
    const result = await run("setup-fail");
    const hit = result.report.findings.find((item) => item.code === "ENV005");
    expect(hit?.evidence).toContain("after");
    expect(result.report.commands.some((command) => command.name === "test" && command.pass === "open")).toBe(true);
  });

  it("verifies the suggested allowlist without clearing ENV001", async () => {
    const result = await run("verify");
    expect(result.report.findings.some((item) => item.code === "ENV001" && item.host === "telemetry.example")).toBe(true);
    expect(result.report.verified.copilot).toBe(true);
    expect(result.report.verdict.copilot).toBe("fail");
  });

  it("removes containers on SIGINT and leaves them only with --keep", async () => {
    const root = await fixture("hang");
    const child = spawn(
      process.execPath,
      [join(process.cwd(), "dist", "cli", "index.js"), "run", "--offline-stub", "--config", ".github/sandcanary.yml"],
      {
        cwd: root,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.on("error", () => {});
    const seen = await waitForContainer(20_000);
    expect(seen).toBe(true);
    child.kill("SIGINT");
    const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
    expect(code).toBe(130);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const left = await runRuntime(runtime, ["ps", "-q", "--filter", "label=sandcanary-run"]);
    expect(left.stdout.trim()).toBe("");

    const keepRoot = await fixture("baseline");
    const kept = await rehearse({
      root: keepRoot,
      config: loadConfig(join(keepRoot, ".github", "sandcanary.yml")),
      keep: true,
      offlineStub: true,
      signals: false,
      proxyBundle,
    });
    expect(kept.notes.join("\n")).toContain("--keep");
    const staying = await runRuntime(runtime, ["ps", "-q", "--filter", "label=sandcanary-run"]);
    expect(staying.stdout.trim().length).toBeGreaterThan(0);
    const ids = staying.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
    await runRuntime(runtime, ["rm", "-f", ...ids]);
  }, 180_000);
});

async function waitForContainer(timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const listed = await runRuntime(runtime, ["ps", "-q", "--filter", "label=sandcanary-run"]);
    if (listed.stdout.trim()) return true;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

if (!ready) {
  console.log("integration skipped: docker or dist/proxy/index.js is missing");
}
