import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandSpec, Config } from "./schema.js";

export type StackName = "node" | "python" | "go" | "rust";

export interface Detected {
  stacks: StackName[];
  packageManager: "npm" | "pnpm" | "yarn" | null;
  nodeVersionFile: string | null;
  nodeVersion: string | null;
  setup: CommandSpec[];
  agent: CommandSpec[];
}

interface PackageJson {
  scripts?: Record<string, string>;
  packageManager?: string;
  engines?: { node?: string };
}

export function detectStack(root: string, config: Pick<Config, "detect">): Detected {
  const wanted = config.detect.stack;
  const stacks: StackName[] = [];
  const setup: CommandSpec[] = [];
  const agent: CommandSpec[] = [];
  let packageManager: Detected["packageManager"] = null;
  let nodeVersionFile: string | null = null;
  let nodeVersion: string | null = null;

  if (wanted === "auto" || wanted === "node") {
    const node = detectNode(root, config.detect.node_version_file);
    if (node) {
      stacks.push("node");
      packageManager = node.packageManager;
      nodeVersionFile = node.nodeVersionFile;
      nodeVersion = node.nodeVersion;
      setup.push(...node.setup);
      agent.push(...node.agent);
    }
  }
  if (wanted === "auto" || wanted === "python") {
    const python = detectPython(root);
    if (python) {
      stacks.push("python");
      setup.push(...python.setup);
      agent.push(...python.agent);
    }
  }
  if (wanted === "auto" || wanted === "go") {
    if (existsSync(join(root, "go.mod"))) {
      stacks.push("go");
      setup.push(inferred("download", "go mod download"));
      agent.push(inferred("test", "go test ./..."));
    }
  }
  if (wanted === "auto" || wanted === "rust") {
    if (existsSync(join(root, "Cargo.toml"))) {
      stacks.push("rust");
      setup.push(inferred("fetch", "cargo fetch"));
      agent.push(inferred("test", "cargo test"));
    }
  }
  return { stacks, packageManager, nodeVersionFile, nodeVersion, setup, agent };
}

function detectNode(root: string, versionFiles: readonly string[]): Omit<Detected, "stacks"> | null {
  const manifestPath = join(root, "package.json");
  if (!existsSync(manifestPath)) return null;
  const manifest = readJson(manifestPath);
  const packageManager = managerFor(root, manifest);
  const bin = packageManager;
  const setup: CommandSpec[] = [];
  if (manifest.packageManager) setup.push(inferred("toolchain", "corepack enable"));
  const locked =
    packageManager === "pnpm"
      ? existsSync(join(root, "pnpm-lock.yaml"))
      : packageManager === "yarn"
        ? existsSync(join(root, "yarn.lock"))
        : existsSync(join(root, "package-lock.json")) || existsSync(join(root, "npm-shrinkwrap.json"));
  const install =
    packageManager === "npm"
      ? locked
        ? "npm ci"
        : "npm install"
      : packageManager === "yarn" && existsSync(join(root, ".yarnrc.yml"))
        ? "yarn install --immutable"
        : locked
          ? `${bin} install --frozen-lockfile`
          : `${bin} install`;
  setup.push(inferred("install", install));
  const agent: CommandSpec[] = [];
  if (manifest.scripts?.build) agent.push(inferred("build", `${bin} run build`));
  if (manifest.scripts?.test && manifest.scripts.test !== 'echo "Error: no test specified" && exit 1') {
    agent.push(inferred("test", `${bin} test`));
  }
  if (manifest.scripts?.lint) agent.push({ ...inferred("lint", `${bin} run lint`), optional: true });
  const nodeVersionFile = versionFiles.find((file) => existsSync(join(root, file))) ?? null;
  const nodeVersion = nodeVersionFile ? readVersion(root, nodeVersionFile) : (manifest.engines?.node ?? null);
  return { packageManager, nodeVersionFile, nodeVersion, setup, agent };
}

function detectPython(root: string): { setup: CommandSpec[]; agent: CommandSpec[] } | null {
  const pyproject = existsSync(join(root, "pyproject.toml"));
  const requirements = existsSync(join(root, "requirements.txt"));
  const uvLock = existsSync(join(root, "uv.lock"));
  if (!pyproject && !requirements && !uvLock) return null;
  if (uvLock) {
    return {
      setup: [inferred("install", "uv sync")],
      agent: [inferred("test", "uv run pytest")],
    };
  }
  if (requirements) {
    return {
      setup: [inferred("install", "python -m pip install -r requirements.txt")],
      agent: [inferred("test", "python -m pytest")],
    };
  }
  return {
    setup: [inferred("install", "python -m pip install .")],
    agent: [inferred("test", "python -m pytest")],
  };
}

function managerFor(root: string, manifest: PackageJson): "npm" | "pnpm" | "yarn" {
  const field = manifest.packageManager?.split("@")[0];
  if (field === "pnpm" || field === "yarn" || field === "npm") return field;
  if (existsSync(join(root, "pnpm-lock.yaml"))) return "pnpm";
  if (existsSync(join(root, "yarn.lock")) || existsSync(join(root, ".yarnrc.yml"))) return "yarn";
  return "npm";
}

function readVersion(root: string, file: string): string | null {
  const text = readFileSync(join(root, file), "utf8");
  if (file.endsWith(".tool-versions")) {
    const line = text
      .split("\n")
      .map((entry) => entry.trim())
      .find((entry) => /^(nodejs|node)\s+/.test(entry));
    return line?.split(/\s+/)[1] ?? null;
  }
  const line = text
    .split("\n")
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0 && !entry.startsWith("#"));
  return line ?? null;
}

function readJson(path: string): PackageJson {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as PackageJson;
  } catch {
    return {};
  }
}

function inferred(name: string, run: string): CommandSpec {
  return { name, run, inferred: true };
}
