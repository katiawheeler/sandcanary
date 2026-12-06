import { parse } from "yaml";
import { finding, type Finding } from "../../model.js";
import { sanitizeEvidence } from "../../text.js";

const KNOWN_ENV_KEYS = new Set(["install", "start", "terminals", "build", "snapshot", "repositoryDependencies"]);
const KNOWN_BUILD_KEYS = new Set(["dockerfile", "context"]);

export function copilotWorkflowFindings(text: string | null, options: { required: boolean }): Finding[] {
  if (text === null) {
    if (!options.required) return [];
    return [
      finding({
        code: "ENV009",
        name: "config-invalid",
        severity: "error",
        target: "copilot",
        command: null,
        host: null,
        evidence: ".github/workflows/copilot-setup-steps.yml is absent. Copilot reads it from the default branch.",
        fix: [{ kind: "edit_config", detail: "Add the workflow on the default branch, or generate it." }],
      }),
    ];
  }
  let doc: unknown;
  try {
    doc = parse(text, { version: "1.2" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [invalid("copilot", `copilot-setup-steps.yml is not valid YAML. ${message}`)];
  }
  const jobs = isRecord(doc) ? doc.jobs : undefined;
  if (!isRecord(jobs)) return [invalid("copilot", "copilot-setup-steps.yml has no jobs mapping.")];
  const names = Object.keys(jobs);
  const findings: Finding[] = [];
  if (names.length !== 1) {
    findings.push(
      invalid("copilot", `copilot-setup-steps.yml has ${names.length} jobs (${names.join(", ")}). Copilot requires exactly one.`),
    );
  }
  if (!names.includes("copilot-setup-steps")) {
    findings.push(
      invalid(
        "copilot",
        `The job must be named copilot-setup-steps. Found: ${names.join(", ") || "(none)"}.`,
      ),
    );
  }
  return findings;
}

export function environmentFindings(text: string | null, fileExists: (path: string) => boolean): Finding[] {
  if (text === null) return [];
  let doc: unknown;
  try {
    doc = JSON.parse(text) as unknown;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [invalid("cursor", `.cursor/environment.json is not valid JSON. ${message}`)];
  }
  if (!isRecord(doc)) return [invalid("cursor", ".cursor/environment.json must be a JSON object.")];
  const findings: Finding[] = [];
  for (const key of Object.keys(doc)) {
    if (!KNOWN_ENV_KEYS.has(key)) {
      findings.push(
        finding({
          code: "ENV009",
          name: "config-invalid",
          severity: "warning",
          target: "cursor",
          command: null,
          host: null,
          evidence: sanitizeEvidence(`Unknown key "${key}" in .cursor/environment.json. The schema is owned by Cursor; sandcanary leaves it in place.`),
          fix: [{ kind: "edit_config", detail: "Remove the key or confirm Cursor still accepts it." }],
        }),
      );
    }
  }
  const build = doc.build;
  if (isRecord(build)) {
    for (const key of Object.keys(build)) {
      if (!KNOWN_BUILD_KEYS.has(key)) {
        findings.push(
          finding({
            code: "ENV009",
            name: "config-invalid",
            severity: "warning",
            target: "cursor",
            command: null,
            host: null,
            evidence: `Unknown key "build.${key}" in .cursor/environment.json.`,
            fix: [{ kind: "edit_config", detail: "Remove the key or confirm Cursor still accepts it." }],
          }),
        );
      }
    }
    const dockerfile = typeof build.dockerfile === "string" ? build.dockerfile : null;
    if (dockerfile && !fileExists(dockerfile)) {
      findings.push(invalid("cursor", `environment.json build.dockerfile "${dockerfile}" does not exist.`));
    }
  }
  return findings;
}

function invalid(target: string, evidence: string): Finding {
  return finding({
    code: "ENV009",
    name: "config-invalid",
    severity: "error",
    target,
    command: null,
    host: null,
    evidence: sanitizeEvidence(evidence),
    fix: [{ kind: "edit_config", detail: "Fix the file." }],
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
