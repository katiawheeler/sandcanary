import type { Config } from "../config/schema.js";
import type { Finding, ReportHost } from "../model.js";
import { copilotRecommendedEntries } from "../profiles/copilot.js";
import { shortSha } from "../text.js";
import { VERSION } from "../version.js";
import { suggestHosts } from "./suggest.js";

export function renderCopilotAllowlist(input: {
  sha: string;
  config: Config;
  hosts: readonly ReportHost[];
  findings: readonly Finding[];
  collapse?: boolean;
}): string {
  const recommended = input.config.profiles.copilot.recommended_allowlist ? copilotRecommendedEntries() : [];
  const { suggested, omittedCovered } = suggestHosts({
    target: "copilot",
    hosts: input.hosts,
    findings: input.findings,
    config: input.config,
    recommended,
    collapse: input.collapse ?? input.config.network.collapse_subdomains,
  });
  const lines = [
    `# sandcanary ${VERSION} | target: copilot | commit ${shortSha(input.sha)}`,
    "# Paste into Settings > Copilot > Internet access > Custom allowlist (repository or organization).",
    `# ${omittedCovered} host${omittedCovered === 1 ? "" : "s"} already covered by Copilot's recommended allowlist ${omittedCovered === 1 ? "is" : "are"} omitted.`,
    "# Every line is an exfiltration path for a prompt-injected agent. Prefer moving the download into setup.",
  ];
  if (input.config.network.collapse_subdomains || input.collapse) {
    lines.push("# collapse_subdomains is on. Entries may be wider than the host that was observed.");
  }
  for (const item of suggested) {
    lines.push(`${item.host.padEnd(24)} # ${item.comment}`);
  }
  if (suggested.length === 0) lines.push("# No additional hosts. The rehearsal did not need a custom allowlist entry.");
  return `${lines.join("\n")}\n`;
}
