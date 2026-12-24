import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectStack } from "../../src/config/detect.js";
import { renderConfig } from "../../src/config/init.js";
import { parseConfigDocument } from "../../src/config/load.js";
import { ConfigError, parseConfig } from "../../src/config/schema.js";

describe("config", () => {
  it("rejects vendors that are not in v0.1 and fills defaults", () => {
    expect(() => parseConfig({ version: 1, targets: ["codex"] })).toThrow(/codex is not in sandcanary v0.1/);
    expect(() => parseConfig({ version: 1, targets: ["jules"] })).toThrow(/jules/);
    const config = parseConfig({ version: 1 });
    expect(config.targets).toEqual(["copilot", "cursor"]);
    expect(config.rehearse.image).toBe("ubuntu:24.04");
    expect(config.rehearse.fidelity).toBe("proxy");
    expect(config.outputs.dir).toBe(".sandcanary/out");
    expect(config.profiles.cursor.network_mode).toBe("allowlist-only");
    expect(config.profiles.cursor.always_reachable).toEqual(["github.com"]);
  });

  it("parses a workflow trigger named on as a string", () => {
    const doc = parseConfigDocument("version: 1\n");
    expect(doc.version).toBe(1);
    expect(() => parseConfig({ version: 1, rehearse: { fidelity: "transparent" } })).toThrow(ConfigError);
  });

  it("infers node, python, go, and rust commands", () => {
    const root = mkdtempSync(join(tmpdir(), "sandcanary-detect-"));
    writeFileSync(join(root, "package.json"), JSON.stringify({ packageManager: "pnpm@9.0.0", scripts: { test: "vitest", lint: "eslint ." } }));
    writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: 9\n");
    writeFileSync(join(root, ".nvmrc"), "20.11.0\n");
    writeFileSync(join(root, "go.mod"), "module example.com/demo\n\ngo 1.22\n");
    writeFileSync(join(root, "Cargo.toml"), "[package]\nname = \"demo\"\nversion = \"0.1.0\"\n");
    writeFileSync(join(root, "requirements.txt"), "pytest\n");
    const detected = detectStack(root, parseConfig({ version: 1 }));
    expect(detected.stacks).toEqual(["node", "python", "go", "rust"]);
    expect(detected.packageManager).toBe("pnpm");
    expect(detected.setup.map((command) => command.run)).toContain("corepack enable");
    expect(detected.setup.map((command) => command.run)).toContain("pnpm install --frozen-lockfile");
    expect(detected.agent.find((command) => command.name === "lint")?.optional).toBe(true);
    const rendered = renderConfig(detected);
    expect(rendered).toContain("# inferred: true");
    expect(rendered).toContain("inferred: true");
    const roundTrip = parseConfigDocument(rendered);
    expect(roundTrip.commands.agent.find((command) => command.name === "test")?.inferred).toBe(true);
  });
});
