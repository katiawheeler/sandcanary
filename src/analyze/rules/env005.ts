import { finding, type CommandRun, type Finding } from "../../model.js";
import { sanitizeEvidence } from "../../text.js";

export function setupFailures(runs: readonly CommandRun[]): Finding[] {
  const findings: Finding[] = [];
  const setup = runs.filter((run) => run.phase === "setup" && run.pass === "open");
  for (const run of setup) {
    if (run.name === "toolchain" || run.timed_out) continue;
    const expected = run.expect_exit ?? 0;
    if (run.exit === expected) continue;
    const skipped = setup.slice(setup.indexOf(run) + 1).filter((item) => item.exit === null).map((item) => item.name);
    const tail = skipped.length > 0 ? ` Remaining setup steps would be skipped: ${skipped.join(", ")}.` : "";
    findings.push(
      finding({
        code: "ENV005",
        name: "setup-step-failed",
        severity: "error",
        target: null,
        command: run.name,
        host: null,
        evidence: sanitizeEvidence(`exit ${run.exit ?? "null"} from \`${run.run}\`.${tail}\n${run.output}`),
        fix: [{ kind: "edit_config", detail: "Fix the setup step. Copilot skips the remaining setup steps after a non-zero exit." }],
      }),
    );
    break;
  }
  return findings;
}
