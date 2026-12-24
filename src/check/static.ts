import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config, Vendor } from "../config/schema.js";
import type { Finding } from "../model.js";
import { uncoveredRegistry } from "../analyze/rules/env008.js";
import { copilotWorkflowFindings, environmentFindings } from "../analyze/rules/env009.js";
import { policyFor } from "../profiles/policy.js";
import { entryCoversHost } from "../profiles/match.js";

const REGISTRY_FILES = [".npmrc", ".yarnrc", ".yarnrc.yml", "pip.conf", "pip.ini"];

export function staticFindings(root: string, config: Config): Finding[] {
  const workflowPath = join(root, ".github", "workflows", "copilot-setup-steps.yml");
  const envPath = join(root, ".cursor", "environment.json");
  const findings: Finding[] = [
    ...copilotWorkflowFindings(readIf(workflowPath), { required: config.profiles.copilot.require_setup_file }),
    ...environmentFindings(readIf(envPath), (path) => existsSync(join(root, path))),
  ];
  for (const registry of findRegistries(root)) {
    for (const target of config.targets) {
      if (registryCovered(registry.host, target, config)) continue;
      findings.push(uncoveredRegistry(registry.host, registry.source, target));
    }
  }
  return findings;
}

export function findRegistries(root: string): Array<{ host: string; source: string }> {
  const found: Array<{ host: string; source: string }> = [];
  const seen = new Set<string>();
  for (const file of REGISTRY_FILES) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    for (const host of registryHosts(readFileSync(path, "utf8"))) {
      const key = `${file}\0${host}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ host, source: file });
    }
  }
  return found;
}

export function registryHosts(text: string): string[] {
  const hosts: string[] = [];
  for (const line of text.split("\n")) {
    if (!/registry|index-url|extra-index-url|npmRegistryServer/i.test(line)) continue;
    if (/^\s*[#;]/.test(line)) continue;
    for (const match of line.matchAll(/https?:\/\/([^/\s"']+)/g)) {
      const host = (match[1] ?? "").replace(/:.*/, "").replace(/\.$/, "").toLowerCase();
      if (!host || host === "localhost" || host.startsWith("127.")) continue;
      hosts.push(host);
    }
  }
  return hosts;
}

function registryCovered(host: string, target: Vendor, config: Config): boolean {
  if (target === "copilot" && !config.profiles.copilot.firewall) return true;
  const policy = policyFor(config, target);
  if (policy.mode === "allow-all") return true;
  return entryCoversHost(host, policy.entries) !== null;
}

function readIf(path: string): string | null {
  if (!existsSync(path)) return null;
  return readFileSync(path, "utf8");
}
