export function renderProbeScript(config: { tools: string[]; hosts: string[] }): string {
  return `#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import dns from "node:dns/promises";
import { readFileSync, writeFileSync } from "node:fs";
import https from "node:https";
import os from "node:os";

const config = ${JSON.stringify(config)};
const tools = config.tools;
const hosts = config.hosts;

const toolVersions = {};
for (const tool of tools) {
  toolVersions[tool] = toolVersion(tool);
}

const reach = [];
for (const host of hosts) {
  const dnsResult = await lookup(host);
  const httpsResult = dnsResult === "ok" ? await head(host) : "skipped";
  reach.push({ host, dns: dnsResult, https: httpsResult, ms: httpsResult === "skipped" ? null : undefined });
}

const report = {
  schema: "sandcanary-probe/v1",
  ts: new Date().toISOString(),
  session: {
    user: os.userInfo().username,
    uid: os.userInfo().uid,
    os: prettyOs(),
    arch: process.arch,
    cpus: os.cpus().length,
    mem_gb: Math.round(os.totalmem() / 1024 / 1024 / 1024),
    disk_free_gb: diskFree(),
  },
  tools: toolVersions,
  env_names: Object.keys(process.env).sort(),
  proxy_env: {
    HTTP_PROXY: Boolean(process.env.HTTP_PROXY),
    HTTPS_PROXY: Boolean(process.env.HTTPS_PROXY),
    NO_PROXY: Boolean(process.env.NO_PROXY),
    http_proxy: Boolean(process.env.http_proxy),
    https_proxy: Boolean(process.env.https_proxy),
    no_proxy: Boolean(process.env.no_proxy),
  },
  reach: reach.map((item) => ({ host: item.host, dns: item.dns, https: item.https })),
};

const body = JSON.stringify(report, null, 2) + "\\n";
const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && process.argv[outIndex + 1]) writeFileSync(process.argv[outIndex + 1], body);
else process.stdout.write(body);

function toolVersion(tool) {
  for (const args of [["--version"], ["-v"], ["version"]]) {
    const result = spawnSync(tool, args, { encoding: "utf8", timeout: 3000 });
    if (result.error) return null;
    if (result.status === 0) {
      const line = \`\${result.stdout || ""}\${result.stderr || ""}\`.trim().split(/\\n/)[0] || "";
      return line.slice(0, 80) || "present";
    }
  }
  return null;
}

function prettyOs() {
  try {
    const text = readFileSync("/etc/os-release", "utf8");
    const match = /^PRETTY_NAME="?(.*?)"?$/m.exec(text);
    if (match) return match[1];
  } catch {
    // The host may not have os-release.
  }
  return os.type() + " " + os.release();
}

function diskFree() {
  const result = spawnSync("df", ["-Pk", "."], { encoding: "utf8", timeout: 3000 });
  const line = (result.stdout || "").trim().split(/\\n/).pop() || "";
  const avail = Number(line.split(/\\s+/)[3]);
  if (!Number.isFinite(avail)) return null;
  return Math.round((avail * 1024) / (1024 * 1024 * 1024));
}

async function lookup(host) {
  try {
    await Promise.race([
      dns.lookup(host),
      new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "TIMEOUT" })), 3000)),
    ]);
    return "ok";
  } catch (error) {
    const code = error && error.code;
    if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "TIMEOUT") return "blocked";
    return "blocked";
  }
}

function head(host) {
  return new Promise((resolve) => {
    const started = Date.now();
    const req = https.request({ host, method: "HEAD", path: "/", timeout: 3000 }, (res) => {
      res.resume();
      void started;
      resolve(res.statusCode && res.statusCode < 500 ? "ok" : "error");
    });
    req.on("timeout", () => {
      req.destroy();
      resolve("timeout");
    });
    req.on("error", () => resolve("error"));
    req.end();
  });
}
`;
}
