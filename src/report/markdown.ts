import type { Report } from "../model.js";
import { ASSUMPTIONS } from "../profiles/types.js";

export function renderMarkdown(report: Report): string {
  const lines: string[] = [
    `# sandcanary report`,
    "",
    `Fidelity: \`${report.fidelity}\` (L${report.fidelity === "static" ? "0" : "1"}). This is a rehearsal, not a vendor sandbox.`,
    "",
    `Repo \`${report.repo}\` at \`${report.head_sha.slice(0, 7)}\`. Tool ${report.tool_version}.`,
    "",
    "| Target | Verdict | Verified |",
    "| --- | --- | --- |",
  ];
  for (const target of report.targets) {
    const verified = report.verified[target];
    const label = verified === true ? "yes" : "unverified";
    lines.push(`| ${target} | ${report.verdict[target] ?? "pass"} | ${label} |`);
  }
  lines.push("", "## Findings", "");
  if (report.findings.length === 0) lines.push("No findings.");
  for (const item of report.findings) {
    const where = [item.target, item.command, item.host].filter(Boolean).join(" · ");
    lines.push(`### ${item.code} ${item.name} (${item.severity})${where ? ` — ${where}` : ""}`);
    lines.push("");
    lines.push(item.evidence || "(no output)");
    if (item.botfault) {
      lines.push("");
      lines.push(`botfault: \`${item.botfault.cause}\` / \`${item.botfault.subcause ?? "none"}\``);
    }
    for (const fix of item.fix) {
      const detail = fix.run ?? fix.host ?? fix.detail ?? "";
      lines.push(`- fix ${fix.kind}${detail ? `: ${detail}` : ""}`);
    }
    lines.push("");
  }
  lines.push("## Hosts", "");
  if (report.hosts.length === 0) lines.push("No hosts observed.");
  else {
    lines.push("| Host | Phase | Command | Count | Blocked in | Covered by |", "| --- | --- | --- | --- | --- | --- |");
    for (const host of report.hosts) {
      lines.push(
        `| ${host.host} | ${host.phase} | ${host.command ?? ""} | ${host.count} | ${host.blocked_in.join(", ")} | ${host.covered_by.join(", ")} |`,
      );
    }
  }
  lines.push("", "## Assumptions", "");
  const assumptions = report.assumptions.length > 0 ? report.assumptions : ASSUMPTIONS;
  for (const item of assumptions) {
    lines.push(`- **${item.status}** (${item.target}) ${item.detail}`);
  }
  if (report.warnings.length > 0) {
    lines.push("", "## Warnings", "");
    for (const warning of report.warnings) lines.push(`- ${warning}`);
  }
  if (report.sandbox.image) {
    lines.push("", "## Sandbox", "");
    lines.push(`- image: \`${report.sandbox.image}\`${report.sandbox.image_digest ? ` (${report.sandbox.image_digest})` : ""}`);
    lines.push(`- user: \`${report.sandbox.user ?? "unknown"}\``);
    lines.push(`- offline stub: ${report.sandbox.offline_stub ? "yes" : "no"}`);
  }
  lines.push("");
  return lines.join("\n");
}

export function renderSummary(report: Report): string {
  const blocked = new Set(report.hosts.filter((host) => host.blocked_in.length > 0).map((host) => host.host));
  const lines = [
    "<!-- sandcanary:sticky -->",
    `**sandcanary** \`${report.fidelity}\` · ${report.targets.map((target) => `${target}=${report.verdict[target] ?? "pass"}`).join(", ")}`,
    "",
    `${blocked.size} blocked host${blocked.size === 1 ? "" : "s"}. ${report.findings.length} finding${report.findings.length === 1 ? "" : "s"}.`,
    "",
  ];
  for (const item of report.findings.slice(0, 20)) {
    lines.push(`- \`${item.code}\` ${item.name} (${item.severity}) ${[item.target, item.host, item.command].filter(Boolean).join(" ")}`.trimEnd());
  }
  if (report.findings.length > 20) lines.push(`- … ${report.findings.length - 20} more in the report artifact`);
  const unverified = report.targets.filter((target) => report.verified[target] !== true);
  if (unverified.length > 0) lines.push("", `Unverified: ${unverified.join(", ")}.`);
  lines.push("");
  return lines.join("\n");
}
