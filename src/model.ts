export type Severity = "error" | "warning" | "info";
export type Verdict = "pass" | "pass_with_warnings" | "fail";

export interface Fix {
  kind:
    | "move_to_setup"
    | "allowlist"
    | "install_tool"
    | "declare_secret"
    | "edit_config"
    | "make_idempotent"
    | "noninteractive";
  run?: string;
  host?: string;
  detail?: string;
}

export interface Finding {
  code: string;
  name: string;
  severity: Severity;
  target: string | null;
  command: string | null;
  host: string | null;
  evidence: string;
  fix: Fix[];
  botfault: { cause: string; subcause: string | null };
  ignored?: boolean;
}

export interface ObservedHost {
  host: string;
  port: number;
  count: number;
  decision: "allowed" | "denied";
}

export interface CommandRun {
  phase: "setup" | "agent";
  pass: "open" | "enforce" | "verify" | "idempotency";
  target: string | null;
  name: string;
  run: string;
  exit: number | null;
  inferred: boolean;
  duration_s: number;
  timed_out: boolean;
  output: string;
  optional: boolean;
  hosts: ObservedHost[];
  expect_exit?: number;
}

export interface ReportHost {
  host: string;
  phase: "setup" | "agent";
  command?: string;
  count: number;
  blocked_in: string[];
  covered_by: string[];
}

export interface ReportCommand {
  phase: "setup" | "agent";
  pass?: "open" | "enforce" | "verify" | "idempotency";
  target?: string;
  name: string;
  run: string;
  exit: number | null;
  inferred: boolean;
  duration_s: number;
  optional?: boolean;
}

export interface Report {
  schema: "sandcanary/v1";
  tool_version: string;
  repo: string;
  head_sha: string;
  ts: string;
  fidelity: "proxy" | "static";
  targets: string[];
  commands: ReportCommand[];
  hosts: ReportHost[];
  findings: Finding[];
  verdict: Record<string, Verdict>;
  verified: Record<string, boolean>;
  assumptions: Array<{ id: string; target: string; status: "verified" | "assumed"; detail: string }>;
  warnings: string[];
  sandbox: {
    image: string | null;
    image_digest: string | null;
    user: string | null;
    offline_stub: boolean;
  };
}

export function botfaultFor(code: string): { cause: string; subcause: string | null } {
  switch (code) {
    case "ENV001":
    case "ENV002":
    case "ENV008":
      return { cause: "setup", subcause: "network" };
    case "ENV003":
      return { cause: "setup", subcause: "missing_tool" };
    case "ENV004":
      return { cause: "setup", subcause: "secret_unavailable" };
    case "ENV005":
      return { cause: "setup", subcause: "setup_step_failed" };
    case "ENV006":
      return { cause: "infra", subcause: "hang" };
    case "ENV007":
      return { cause: "setup", subcause: "install_not_idempotent" };
    case "ENV009":
      return { cause: "setup", subcause: "config_invalid" };
    case "ENV011":
      return { cause: "unknown", subcause: "baseline_failing" };
    default:
      return { cause: "unknown", subcause: null };
  }
}

export function finding(input: Omit<Finding, "botfault"> & { botfault?: Finding["botfault"] }): Finding {
  return {
    ...input,
    botfault: input.botfault ?? botfaultFor(input.code),
  };
}
