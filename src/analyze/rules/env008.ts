import { finding, type Finding } from "../../model.js";
import { sanitizeEvidence } from "../../text.js";

export function uncoveredRegistry(host: string, source: string, target: string): Finding {
  return finding({
    code: "ENV008",
    name: "private-registry-unreachable",
    severity: "warning",
    target,
    command: null,
    host,
    evidence: sanitizeEvidence(`${source} points at ${host}, and ${target} does not allow it.`),
    fix: [
      { kind: "allowlist", host, detail: "Allowlist the exact host and add credentials as a vendor secret." },
    ],
  });
}
