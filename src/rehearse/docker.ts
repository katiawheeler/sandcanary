import { CommandMissing, spawnCommand, type SpawnResult } from "../exec.js";

export class DockerUnavailable extends Error {
  constructor(runtime: string) {
    super(
      `${runtime} is not available. Install Docker or Podman and try again. \`sandcanary check\` does not need a container runtime.`,
    );
    this.name = "DockerUnavailable";
  }
}

export async function runRuntime(
  runtime: string,
  args: readonly string[],
  options: { timeoutMs?: number } = {},
): Promise<SpawnResult> {
  try {
    return await spawnCommand(runtime, args, options);
  } catch (error) {
    if (error instanceof CommandMissing) throw new DockerUnavailable(runtime);
    throw error;
  }
}

export async function runtimeAvailable(runtime: string): Promise<boolean> {
  try {
    const result = await runRuntime(runtime, ["version", "--format", "{{.Server.Version}}"], { timeoutMs: 15_000 });
    return result.code === 0 && result.stdout.trim().length > 0;
  } catch {
    return false;
  }
}

export function workContainerArgs(input: {
  name: string;
  runId: string;
  image: string;
  network: string;
  user: string;
  cpus: number;
  memory: string;
  pids: number;
  env: Record<string, string>;
}): string[] {
  const args = [
    "run",
    "-d",
    "--name",
    input.name,
    "--label",
    `sandcanary-run=${input.runId}`,
    "--network",
    input.network,
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    String(input.pids),
    "--memory",
    input.memory,
    "--cpus",
    String(input.cpus),
    "--user",
    input.user,
  ];
  for (const [key, value] of Object.entries(input.env)) {
    args.push("-e", `${key}=${value}`);
  }
  args.push("--entrypoint", "sleep", input.image, "infinity");
  return args;
}

export function execArgs(container: string, command: string, timeoutSeconds: number, workdir: string): string[] {
  return [
    "exec",
    "-w",
    workdir,
    container,
    "timeout",
    "-s",
    "KILL",
    String(timeoutSeconds),
    "sh",
    "-c",
    command,
  ];
}
