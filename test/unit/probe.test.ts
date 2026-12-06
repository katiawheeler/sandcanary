import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareHasDrift, compareReports, type ProbeReport } from "../../src/probe/compare.js";
import { emitProbeScript, probePrompt, runProbe } from "../../src/probe/probe.js";
import { cursorMention } from "../../src/version.js";
import type { Report } from "../../src/model.js";
import Ajv from "ajv";
import { readFileSync } from "node:fs";

describe("probe", () => {
  it("emits one script and keeps environment values out of the JSON", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sandcanary-probe-"));
    const script = join(dir, "probe.mjs");
    emitProbeScript(script, { tools: ["node", "pnpm"], hosts: [] });
    const text = readFileSync(script, "utf8");
    expect(text).not.toMatch(/from ["'](?!node:)/);
    process.env.SANDCANARY_SECRET_VALUE = "super-secret-value";
    const probe = await runProbe({ tools: ["node"], hosts: [] }, null);
    expect(probe.schema).toBe("sandcanary-probe/v1");
    expect(probe.env_names).toContain("SANDCANARY_SECRET_VALUE");
    expect(JSON.stringify(probe)).not.toContain("super-secret-value");
    expect(probe.tools.node).toMatch(/v?\d+/);
    const ajv = new Ajv({ strict: false });
    const validate = ajv.compile(JSON.parse(readFileSync("schema/probe.v1.json", "utf8")));
    expect(validate(probe)).toBe(true);
    delete process.env.SANDCANARY_SECRET_VALUE;
  });

  it("compares tools, hosts, user, and proxy", () => {
    const report = {
      schema: "sandcanary/v1",
      fidelity: "proxy",
      hosts: [
        { host: "wordpress.org", phase: "agent", count: 1, blocked_in: [], covered_by: [] },
        { host: "blocked.example", phase: "agent", count: 1, blocked_in: ["copilot"], covered_by: [] },
      ],
      sandbox: { image: "ubuntu:24.04", image_digest: null, user: "root", offline_stub: false },
    } as unknown as Report;
    const probe: ProbeReport = {
      schema: "sandcanary-probe/v1",
      ts: "2026-12-06T00:00:00Z",
      session: { user: "runner", uid: 1001, os: "Ubuntu", arch: "x64", cpus: 2, mem_gb: 8, disk_free_gb: 10 },
      tools: { node: "v20.0.0", pnpm: null },
      env_names: ["PATH"],
      proxy_env: { HTTP_PROXY: false, HTTPS_PROXY: false, NO_PROXY: false },
      reach: [
        { host: "wordpress.org", dns: "blocked", https: "skipped" },
        { host: "blocked.example", dns: "ok", https: "ok" },
      ],
    };
    const result = compareReports(report, probe, ["node", "go"]);
    expect(result.hosts_too_lenient).toEqual(["wordpress.org"]);
    expect(result.hosts_too_strict).toEqual(["blocked.example"]);
    expect(result.tools_only_rehearsal).toEqual(["go"]);
    expect(result.user).toEqual({ rehearsal: "root", probe: "runner" });
    expect(result.proxy).toEqual({ rehearsal: true, probe: false });
    expect(result.text).toContain("too lenient");
    expect(compareHasDrift(result)).toBe(true);
  });

  it("uses @build on and after 7 Dec 2026", () => {
    expect(cursorMention(new Date("2026-12-06T23:00:00Z"))).toBe("@cursor");
    expect(cursorMention(new Date("2026-12-07T00:00:00Z"))).toBe("@build");
    expect(probePrompt({ tools: [], hosts: ["github.com"] }, new Date("2026-12-07T00:00:00Z"))).toContain("@build");
    expect(probePrompt({ tools: [], hosts: [] }, new Date("2026-12-06T00:00:00Z"))).toContain("@cursor");
  });
});
