import { z } from "zod";

export const VENDORS = ["copilot", "cursor"] as const;
export type Vendor = (typeof VENDORS)[number];

export const OUTPUT_FORMATS = [
  "report-json",
  "report-md",
  "copilot-allowlist",
  "copilot-setup-steps",
  "cursor-environment",
  "cursor-network",
] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

const commandSchema = z.strictObject({
  name: z.string().min(1),
  run: z.string().min(1),
  optional: z.boolean().optional(),
  timeout: z.string().optional(),
  expect_exit: z.number().int().nonnegative().optional(),
  inferred: z.boolean().optional(),
});

export type CommandSpec = z.infer<typeof commandSchema>;

const rawSchema = z.strictObject({
  version: z.union([z.literal(1), z.literal("1")]),
  targets: z.array(z.string()).optional(),
  detect: z
    .strictObject({
      stack: z.enum(["auto", "node", "python", "go", "rust"]).optional(),
      node_version_file: z.array(z.string()).optional(),
    })
    .optional(),
  rehearse: z
    .strictObject({
      runtime: z.enum(["docker", "podman"]).optional(),
      image: z.string().optional(),
      user: z.string().optional(),
      fidelity: z.literal("proxy").optional(),
      limits: z
        .strictObject({
          cpus: z.number().positive().optional(),
          memory: z.string().optional(),
          pids: z.number().int().positive().optional(),
          command_timeout: z.string().optional(),
          total_timeout: z.string().optional(),
        })
        .optional(),
      verify: z.boolean().optional(),
    })
    .optional(),
  commands: z
    .strictObject({
      setup: z.array(commandSchema).optional(),
      agent: z.array(commandSchema).optional(),
    })
    .optional(),
  network: z
    .strictObject({
      allowlist: z.array(z.string()).optional(),
      never_allow: z.array(z.string()).optional(),
      collapse_subdomains: z.boolean().optional(),
    })
    .optional(),
  secrets: z
    .strictObject({
      declared: z.array(z.string()).optional(),
    })
    .optional(),
  profiles: z
    .strictObject({
      copilot: z
        .strictObject({
          firewall: z.boolean().optional(),
          recommended_allowlist: z.boolean().optional(),
          runs_on: z.string().optional(),
          require_setup_file: z.boolean().optional(),
        })
        .optional(),
      cursor: z
        .strictObject({
          network_mode: z.enum(["allow-all", "default+allowlist", "allowlist-only"]).optional(),
          always_reachable: z.array(z.string()).optional(),
          default_allowlist: z.array(z.string()).optional(),
        })
        .optional(),
    })
    .optional(),
  policy: z
    .strictObject({
      fail_on: z.enum(["error", "warning", "never"]).optional(),
      ignore: z.array(z.string()).optional(),
    })
    .optional(),
  outputs: z
    .strictObject({
      dir: z.string().optional(),
      formats: z.array(z.enum(OUTPUT_FORMATS)).optional(),
    })
    .optional(),
  probe: z
    .strictObject({
      tools: z.array(z.string()).optional(),
      hosts: z.array(z.string()).optional(),
    })
    .optional(),
});

export interface Config {
  version: 1;
  targets: Vendor[];
  detect: { stack: "auto" | "node" | "python" | "go" | "rust"; node_version_file: string[] };
  rehearse: {
    runtime: "docker" | "podman";
    image: string;
    user: string;
    fidelity: "proxy";
    limits: { cpus: number; memory: string; pids: number; command_timeout: string; total_timeout: string };
    verify: boolean;
  };
  commands: { setup: CommandSpec[]; agent: CommandSpec[] };
  network: { allowlist: string[]; never_allow: string[]; collapse_subdomains: boolean };
  secrets: { declared: string[] };
  profiles: {
    copilot: {
      firewall: boolean;
      recommended_allowlist: boolean;
      runs_on: string;
      require_setup_file: boolean;
    };
    cursor: {
      network_mode: "allow-all" | "default+allowlist" | "allowlist-only";
      always_reachable: string[];
      default_allowlist: string[];
    };
  };
  policy: { fail_on: "error" | "warning" | "never"; ignore: string[] };
  outputs: { dir: string; formats: OutputFormat[] };
  probe: { tools: string[]; hosts: string[] };
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function defaultConfig(): Config {
  return parseConfig({});
}

export function parseConfig(input: unknown): Config {
  const parsed = rawSchema.safeParse(input ?? {});
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid sandcanary config. ${detail}`);
  }
  const raw = parsed.data;
  const targets = resolveTargets(raw.targets);
  return {
    version: 1,
    targets,
    detect: {
      stack: raw.detect?.stack ?? "auto",
      node_version_file: raw.detect?.node_version_file ?? [".nvmrc", ".node-version", ".tool-versions"],
    },
    rehearse: {
      runtime: raw.rehearse?.runtime ?? "docker",
      image: raw.rehearse?.image ?? "ubuntu:24.04",
      user: raw.rehearse?.user ?? "root",
      fidelity: "proxy",
      limits: {
        cpus: raw.rehearse?.limits?.cpus ?? 2,
        memory: raw.rehearse?.limits?.memory ?? "4g",
        pids: raw.rehearse?.limits?.pids ?? 1024,
        command_timeout: raw.rehearse?.limits?.command_timeout ?? "10m",
        total_timeout: raw.rehearse?.limits?.total_timeout ?? "40m",
      },
      verify: raw.rehearse?.verify ?? true,
    },
    commands: {
      setup: raw.commands?.setup ?? [],
      agent: raw.commands?.agent ?? [],
    },
    network: {
      allowlist: raw.network?.allowlist ?? [],
      never_allow: raw.network?.never_allow ?? [],
      collapse_subdomains: raw.network?.collapse_subdomains ?? false,
    },
    secrets: { declared: raw.secrets?.declared ?? [] },
    profiles: {
      copilot: {
        firewall: raw.profiles?.copilot?.firewall ?? true,
        recommended_allowlist: raw.profiles?.copilot?.recommended_allowlist ?? true,
        runs_on: raw.profiles?.copilot?.runs_on ?? "ubuntu-latest",
        require_setup_file: raw.profiles?.copilot?.require_setup_file ?? false,
      },
      cursor: {
        network_mode: raw.profiles?.cursor?.network_mode ?? "allowlist-only",
        always_reachable: raw.profiles?.cursor?.always_reachable ?? ["github.com"],
        default_allowlist: raw.profiles?.cursor?.default_allowlist ?? [],
      },
    },
    policy: {
      fail_on: raw.policy?.fail_on ?? "error",
      ignore: raw.policy?.ignore ?? [],
    },
    outputs: {
      dir: raw.outputs?.dir ?? ".sandcanary/out",
      formats: raw.outputs?.formats ?? [...OUTPUT_FORMATS],
    },
    probe: {
      tools: raw.probe?.tools ?? [],
      hosts: raw.probe?.hosts ?? [],
    },
  };
}

function resolveTargets(values: string[] | undefined): Vendor[] {
  const targets = values ?? ["copilot", "cursor"];
  if (targets.length === 0) {
    throw new ConfigError("targets must include copilot, cursor, or both.");
  }
  for (const target of targets) {
    if (target === "codex" || target === "jules") {
      throw new ConfigError(
        `${target} is not in sandcanary v0.1. This version accepts copilot and cursor. ${target} output is planned for a later version.`,
      );
    }
    if (target !== "copilot" && target !== "cursor") {
      throw new ConfigError(`Unknown target "${target}". sandcanary v0.1 accepts copilot and cursor.`);
    }
  }
  return [...new Set(targets)] as Vendor[];
}

export function commandsAreEmpty(config: Config): boolean {
  return config.commands.setup.length === 0 && config.commands.agent.length === 0;
}
