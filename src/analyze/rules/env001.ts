import { finding, type CommandRun, type Finding } from "../../model.js";
import { sanitizeEvidence } from "../../text.js";

export function blockedHosts(runs: readonly CommandRun[], baseline: ReadonlySet<string>): Finding[] {
  const findings: Finding[] = [];
  const open = new Map(
    runs.filter((run) => run.phase === "agent" && run.pass === "open").map((run) => [run.name, run]),
  );
  for (const run of runs) {
    if (run.phase !== "agent" || run.pass !== "enforce" || !run.target) continue;
    const opened = open.get(run.name);
    if (!opened) continue;
    const expected = opened.expect_exit ?? 0;
    if (opened.exit !== expected || baseline.has(run.name)) continue;
    const denied = run.hosts.filter((host) => host.decision === "denied");
    const seen = new Set<string>();
    for (const host of denied) {
      if (seen.has(host.host)) continue;
      seen.add(host.host);
      findings.push(
        finding({
          code: "ENV001",
          name: "blocked-host",
          severity: run.optional ? "warning" : "error",
          target: run.target,
          command: run.name,
          host: host.host,
          evidence: sanitizeEvidence(
            `proxy denied ${host.host}:${host.port} while running '${run.name}' (${host.count} request${host.count === 1 ? "" : "s"})`,
          ),
          fix: [{ kind: "allowlist", host: host.host }],
        }),
      );
    }
  }
  return findings;
}
