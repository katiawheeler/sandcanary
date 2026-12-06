import { finding, type CommandRun, type Finding } from "../../model.js";
import { majorVersion, sanitizeEvidence } from "../../text.js";

const MISSING = /command not found|not found in \$PATH|No such file or directory/i;

export function missingTools(runs: readonly CommandRun[]): Finding[] {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const run of runs) {
    if (run.pass === "verify" || run.pass === "idempotency") continue;
    const missing = run.exit === 127 || MISSING.test(run.output);
    if (!missing) continue;
    const key = `${run.phase}:${run.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push(
      finding({
        code: "ENV003",
        name: "missing-tool",
        severity: run.optional ? "warning" : "error",
        target: run.target,
        command: run.name,
        host: null,
        evidence: sanitizeEvidence(`exit ${run.exit ?? "null"} from \`${run.run}\`.\n${run.output}`),
        fix: [{ kind: "install_tool", detail: "Install or pin the tool in the setup phase." }],
      }),
    );
  }
  return findings;
}

export function versionMismatch(tool: string, wanted: string, found: string | null): Finding | null {
  if (/^lts\//i.test(wanted.trim())) return null;
  const wantedMajor = majorVersion(wanted);
  if (!wantedMajor) return null;
  if (!found || found === "missing") {
    return finding({
      code: "ENV003",
      name: "missing-tool",
      severity: "error",
      target: null,
      command: "toolchain",
      host: null,
      evidence: sanitizeEvidence(`${tool} is not installed. The repo asks for ${wanted}.`),
      fix: [{ kind: "install_tool", detail: `Install ${tool} ${wanted} in setup.` }],
    });
  }
  const foundMajor = majorVersion(found);
  if (foundMajor === wantedMajor) return null;
  return finding({
    code: "ENV003",
    name: "missing-tool",
    severity: "error",
    target: null,
    command: "toolchain",
    host: null,
    evidence: sanitizeEvidence(`${tool} is ${found}, and the repo asks for ${wanted}.`),
    fix: [{ kind: "install_tool", detail: `Pin ${tool} ${wanted} in setup.` }],
  });
}
