import type { Config, Vendor } from "../config/schema.js";
import type { Finding, ReportHost } from "../model.js";
import { decide, parentDomain, parseEntries, type AllowEntry } from "../profiles/match.js";

export interface SuggestedHost {
  host: string;
  comment: string;
  widened: boolean;
}

export function suggestHosts(input: {
  target: Vendor;
  hosts: readonly ReportHost[];
  findings: readonly Finding[];
  config: Config;
  recommended: readonly AllowEntry[];
  collapse: boolean;
}): { suggested: SuggestedHost[]; omittedCovered: number; withheld: string[] } {
  const never = parseEntries(input.config.network.never_allow);
  const seen = new Map<string, { count: number; command: string; recipe: boolean }>();
  let omittedCovered = 0;
  const covered = new Set<string>();
  for (const host of input.hosts) {
    if (input.recommended.length > 0 && covers(host.host, input.recommended)) {
      if (!covered.has(host.host)) {
        covered.add(host.host);
        omittedCovered += 1;
      }
    }
  }
  for (const host of input.hosts) {
    if (host.phase !== "agent") continue;
    if (covered.has(host.host)) continue;
    if (!host.blocked_in.includes(input.target)) continue;
    const recipe = input.findings.some((item) => item.code === "ENV002" && item.host === host.host);
    const current = seen.get(host.host) ?? { count: 0, command: host.command ?? "agent", recipe };
    current.count += host.count;
    current.recipe = current.recipe || recipe;
    seen.set(host.host, current);
  }
  const withheld: string[] = [];
  const suggested: SuggestedHost[] = [];
  for (const [host, info] of [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (deniedByNever(host, never, input.recommended)) {
      withheld.push(host);
      continue;
    }
    const emitted = input.collapse ? parentDomain(host) ?? host : host;
    const widened = emitted !== host;
    const fix = info.recipe ? ", fix available: move_to_setup" : ", no setup alternative found";
    const widen = widened ? `, widened from ${host}` : "";
    suggested.push({
      host: emitted,
      widened,
      comment: `${info.command}: ${info.count} request${info.count === 1 ? "" : "s"}${fix}${widen}`,
    });
  }
  const merged = new Map<string, SuggestedHost>();
  for (const item of suggested) {
    const existing = merged.get(item.host);
    if (!existing) merged.set(item.host, item);
    else existing.comment = `${existing.comment}; ${item.comment}`;
  }
  return { suggested: [...merged.values()], omittedCovered, withheld };
}

function covers(host: string, entries: readonly AllowEntry[]): boolean {
  return decide({ host, port: 443, method: "CONNECT", scheme: "https", path: null }, entries, "enforce").allowed;
}

function deniedByNever(host: string, never: readonly AllowEntry[], recommended: readonly AllowEntry[]): boolean {
  const decision = decide(
    { host, port: 443, method: "CONNECT", scheme: "https", path: null },
    [],
    "enforce",
    never,
    recommended,
  );
  return !decision.allowed && decision.matched !== null && never.some((entry) => entry.raw === decision.matched);
}
