import { finding, type CommandRun, type Finding } from "../../model.js";
import { sanitizeEvidence } from "../../text.js";
import { isHang } from "./env006.js";

const MISSING = /command not found|not found in \$PATH/i;

export function baselineFailures(runs: readonly CommandRun[]): Finding[] {
  const open = runs.filter((run) => run.phase === "agent" && run.pass === "open");
  const findings: Finding[] = [];
  for (const run of open) {
    const expected = run.expect_exit ?? 0;
    if (run.exit === expected) continue;
    if (run.exit === 127 || MISSING.test(run.output) || isHang(run)) continue;
    findings.push(
      finding({
        code: "ENV011",
        name: "baseline-failing",
        severity: "info",
        target: null,
        command: run.name,
        host: null,
        evidence: sanitizeEvidence(
          `exit ${run.exit ?? "null"} with the network open, so this is not an environment block.\n${run.output}`,
        ),
        fix: [],
      }),
    );
  }
  return findings;
}

export function baselineNames(findings: readonly Finding[]): Set<string> {
  return new Set(findings.filter((item) => item.code === "ENV011" && item.command).map((item) => item.command as string));
}
