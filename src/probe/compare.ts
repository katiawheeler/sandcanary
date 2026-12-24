import type { Report } from "../model.js";

export interface ProbeReport {
  schema: "sandcanary-probe/v1";
  ts: string;
  session: {
    user: string;
    uid: number;
    os: string;
    arch: string;
    cpus: number;
    mem_gb: number;
    disk_free_gb: number | null;
  };
  tools: Record<string, string | null>;
  env_names: string[];
  proxy_env: Record<string, boolean>;
  reach: Array<{ host: string; dns: string; https: string }>;
}

export interface CompareResult {
  tools_only_rehearsal: string[];
  tools_only_probe: string[];
  hosts_too_lenient: string[];
  hosts_too_strict: string[];
  user: { rehearsal: string | null; probe: string };
  proxy: { rehearsal: boolean; probe: boolean };
  text: string;
}

export function compareReports(report: Report, probe: ProbeReport, rehearsalTools: readonly string[] = []): CompareResult {
  const rehearsalPresent = new Set(rehearsalTools);
  const probePresent = new Set(Object.entries(probe.tools).filter(([, version]) => version).map(([name]) => name));
  const tools_only_rehearsal = [...rehearsalPresent].filter((tool) => !probePresent.has(tool)).sort();
  const tools_only_probe = [...probePresent].filter((tool) => rehearsalPresent.size > 0 && !rehearsalPresent.has(tool)).sort();
  const blocked = new Set(report.hosts.filter((host) => host.blocked_in.length > 0).map((host) => host.host));
  const allowed = new Set(
    report.hosts.filter((host) => host.blocked_in.length === 0 && host.phase === "agent").map((host) => host.host),
  );
  const hosts_too_lenient: string[] = [];
  const hosts_too_strict: string[] = [];
  for (const reach of probe.reach) {
    const blockedInReality = reach.dns === "blocked" || reach.https === "error" || reach.https === "timeout";
    const openInReality = reach.dns === "ok" && reach.https === "ok";
    if (allowed.has(reach.host) && blockedInReality) hosts_too_lenient.push(reach.host);
    if (blocked.has(reach.host) && openInReality) hosts_too_strict.push(reach.host);
  }
  const probeProxy = Object.values(probe.proxy_env).some(Boolean);
  const rehearsalProxy = report.fidelity === "proxy";
  const lines = [
    "sandcanary compare",
    "",
    `Tools only in the rehearsal: ${tools_only_rehearsal.join(", ") || "(none)"}`,
    `Tools only in the probe: ${tools_only_probe.join(", ") || "(none)"}`,
    `Hosts allowed in the rehearsal but blocked in the probe (profile too lenient): ${hosts_too_lenient.join(", ") || "(none)"}`,
    `Hosts blocked in the rehearsal but open in the probe (profile too strict): ${hosts_too_strict.join(", ") || "(none)"}`,
    `User: rehearsal ${report.sandbox.user ?? "unknown"}, probe ${probe.session.user} (uid ${probe.session.uid})`,
    `Proxy variables: rehearsal ${rehearsalProxy ? "set" : "unset"}, probe ${probeProxy ? "set" : "unset"}`,
    "",
    "Profile correction: attach this probe JSON to an issue if a vendor sandbox disagrees with the rehearsal.",
  ];
  return {
    tools_only_rehearsal,
    tools_only_probe,
    hosts_too_lenient,
    hosts_too_strict,
    user: { rehearsal: report.sandbox.user, probe: probe.session.user },
    proxy: { rehearsal: rehearsalProxy, probe: probeProxy },
    text: lines.join("\n"),
  };
}

export function compareHasDrift(result: CompareResult): boolean {
  const userDiff = result.user.rehearsal !== null && result.user.rehearsal !== result.user.probe;
  return (
    result.tools_only_rehearsal.length > 0 ||
    result.tools_only_probe.length > 0 ||
    result.hosts_too_lenient.length > 0 ||
    result.hosts_too_strict.length > 0 ||
    userDiff ||
    result.proxy.rehearsal !== result.proxy.probe
  );
}
