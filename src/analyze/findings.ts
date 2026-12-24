import type { Config, Vendor } from "../config/schema.js";
import { type CommandRun, type Finding, type Verdict } from "../model.js";
import { blockedHosts } from "./rules/env001.js";
import { upgradeRuntimeDownloads } from "./rules/env002.js";
import { missingTools } from "./rules/env003.js";
import { secretUnavailable } from "./rules/env004.js";
import { setupFailures } from "./rules/env005.js";
import { hangs } from "./rules/env006.js";
import { notIdempotent } from "./rules/env007.js";
import { baselineFailures, baselineNames } from "./rules/env011.js";

export interface AnalyzeInput {
  runs: CommandRun[];
  secrets: string[];
  idempotency: { ran: boolean; failed: boolean; changed: boolean; output: string } | null;
  extra?: Finding[];
}

export function analyze(input: AnalyzeInput): Finding[] {
  const baseline = baselineFailures(input.runs);
  const blocked = upgradeRuntimeDownloads(
    blockedHosts(input.runs, baselineNames(baseline)),
    new Map(input.runs.filter((run) => run.pass === "open").map((run) => [run.name, run.run])),
  );
  const findings = [
    ...(input.extra ?? []),
    ...setupFailures(input.runs),
    ...hangs(input.runs),
    ...missingTools(input.runs),
    ...baseline,
    ...blocked,
    ...secretUnavailable(input.runs, input.secrets),
    ...notIdempotent(input.idempotency),
  ];
  return dedupe(findings);
}

export function judge(
  findings: readonly Finding[],
  targets: readonly Vendor[],
  policy: Config["policy"],
): { findings: Finding[]; verdict: Record<string, Verdict>; exitCode: number } {
  const ignored = new Set(policy.ignore);
  const marked = findings.map((item) => (ignored.has(item.code) ? { ...item, ignored: true } : item));
  const verdict: Record<string, Verdict> = {};
  for (const target of targets) verdict[target] = verdictFor(marked, target);
  return { findings: marked, verdict, exitCode: exitCodeFor(marked, policy) };
}

export function verdictFor(findings: readonly Finding[], target: string): Verdict {
  const relevant = findings.filter((item) => applies(item, target));
  if (relevant.some((item) => item.severity === "error")) return "fail";
  if (relevant.some((item) => item.severity === "warning")) return "pass_with_warnings";
  return "pass";
}

export function exitCodeFor(findings: readonly Finding[], policy: Config["policy"]): number {
  const rank = { info: 0, warning: 1, error: 2 };
  const threshold = policy.fail_on === "never" ? 99 : policy.fail_on === "warning" ? 1 : 2;
  const hit = findings.some((item) => appliesToExit(item) && rank[item.severity] >= threshold);
  return hit ? 1 : 0;
}

function applies(item: Finding, target: string): boolean {
  if (!appliesToExit(item)) return false;
  return item.target === null || item.target === "all" || item.target === target;
}

function appliesToExit(item: Finding): boolean {
  if (item.ignored || item.code === "ENV011") return false;
  return true;
}

function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  const result: Finding[] = [];
  for (const item of findings) {
    const key = [item.code, item.target ?? "", item.command ?? "", item.host ?? "", item.evidence].join("\0");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}
