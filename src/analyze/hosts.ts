import type { Config } from "../config/schema.js";
import type { CommandRun, ReportHost } from "../model.js";
import { copilotRecommendedEntries } from "../profiles/copilot.js";
import { cursorDefaultEntries } from "../profiles/cursor.js";
import { entryCoversHost, parseEntries } from "../profiles/match.js";

export function aggregateHosts(runs: readonly CommandRun[], config: Config): ReportHost[] {
  const groups = new Map<string, ReportHost>();
  for (const run of runs) {
    if (run.pass === "verify" || run.pass === "idempotency") continue;
    for (const host of run.hosts) {
      const key = `${run.phase}\0${run.name}\0${host.host}`;
      const current = groups.get(key) ?? {
        host: host.host,
        phase: run.phase,
        command: run.name,
        count: 0,
        blocked_in: [],
        covered_by: coverLabels(host.host, config),
      };
      current.count += host.count;
      if (host.decision === "denied" && run.pass === "enforce" && run.target && !current.blocked_in.includes(run.target)) {
        current.blocked_in.push(run.target);
      }
      groups.set(key, current);
    }
  }
  return [...groups.values()].sort((a, b) => a.host.localeCompare(b.host) || a.phase.localeCompare(b.phase));
}

export function coverLabels(host: string, config: Config): string[] {
  const labels: string[] = [];
  if (config.profiles.copilot.recommended_allowlist && entryCoversHost(host, copilotRecommendedEntries())) {
    labels.push("copilot-recommended");
  }
  if (entryCoversHost(host, parseEntries(config.network.allowlist))) labels.push("config-allowlist");
  if (entryCoversHost(host, parseEntries(config.profiles.cursor.always_reachable))) labels.push("cursor-always");
  if (
    config.profiles.cursor.network_mode === "default+allowlist" &&
    entryCoversHost(host, cursorDefaultEntries(config.profiles.cursor.default_allowlist))
  ) {
    labels.push("cursor-default");
  }
  return labels;
}
