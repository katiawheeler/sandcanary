import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config/schema.js";
import { judge } from "../../src/analyze/findings.js";
import { staticFindings } from "../../src/check/static.js";
import { VERSION } from "../../src/version.js";

describe("report schema", () => {
  it("accepts a static report", () => {
    const config = parseConfig({ version: 1 });
    const judged = judge(staticFindings(process.cwd(), config), config.targets, config.policy);
    const report = {
      schema: "sandcanary/v1",
      tool_version: VERSION,
      repo: "katiawheeler/sandcanary",
      head_sha: "unknown",
      ts: new Date().toISOString(),
      fidelity: "static",
      targets: config.targets,
      commands: [],
      hosts: [],
      findings: judged.findings,
      verdict: judged.verdict,
      verified: { copilot: false, cursor: false },
    };
    const ajv = new Ajv({ strict: false, allErrors: true });
    const validate = ajv.compile(JSON.parse(readFileSync("schema/report.v1.json", "utf8")));
    expect(validate(report)).toBe(true);
  });
});
