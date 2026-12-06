import { finding, type CommandRun, type Finding } from "../../model.js";
import { sanitizeEvidence } from "../../text.js";

const PROMPT = /password\s*:|passphrase|are you sure|do you want to continue|\(yes\/no\)|\[y\/n\]/i;

export function hangs(runs: readonly CommandRun[]): Finding[] {
  const findings: Finding[] = [];
  for (const run of runs) {
    if (run.pass === "verify" || run.pass === "idempotency") continue;
    const prompted = PROMPT.test(run.output);
    if (!run.timed_out && !prompted) continue;
    if (!run.timed_out && run.exit === (run.expect_exit ?? 0)) continue;
    findings.push(
      finding({
        code: "ENV006",
        name: "hang",
        severity: "error",
        target: run.target,
        command: run.name,
        host: null,
        evidence: sanitizeEvidence(
          run.timed_out
            ? `Timed out with stdin closed while running \`${run.run}\`.\n${run.output}`
            : `Interactive prompt while stdin is closed.\n${run.output}`,
        ),
        fix: [{ kind: "noninteractive", detail: "Use non-interactive flags and set CI=1." }],
      }),
    );
  }
  return findings;
}

export function isHang(run: CommandRun): boolean {
  return run.timed_out || (PROMPT.test(run.output) && run.exit !== (run.expect_exit ?? 0));
}
