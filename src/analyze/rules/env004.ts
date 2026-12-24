import { finding, type CommandRun, type Finding } from "../../model.js";
import { sanitizeEvidence } from "../../text.js";

const AUTH = /\b(?:401|403)\b|E401|E403|unauthorized|forbidden/i;

export function secretUnavailable(runs: readonly CommandRun[], declared: readonly string[]): Finding[] {
  const findings: Finding[] = [];
  const open = new Map(
    runs.filter((run) => run.phase === "agent" && run.pass === "open").map((run) => [run.name, run]),
  );
  for (const run of runs) {
    if (run.pass !== "enforce" || run.exit === (run.expect_exit ?? 0)) continue;
    const opened = open.get(run.name);
    const openText = opened?.output ?? "";
    const named = declared.filter((name) => name.length >= 3 && run.output.includes(name) && !openText.includes(name));
    const auth = AUTH.test(run.output) && !AUTH.test(openText);
    if (named.length === 0 && !auth) continue;
    findings.push(
      finding({
        code: "ENV004",
        name: "secret-unavailable",
        severity: "error",
        target: run.target,
        command: run.name,
        host: null,
        evidence: sanitizeEvidence(
          named.length > 0
            ? `Declared secret ${named.join(", ")} appears in the enforced-pass output.\n${run.output}`
            : `Registry auth failed in the enforced pass only.\n${run.output}`,
        ),
        fix: [
          {
            kind: "declare_secret",
            detail: "Provide the credential as the vendor's secret type, or use a public mirror. Values are never passed into the rehearsal.",
          },
        ],
      }),
    );
  }
  return findings;
}
