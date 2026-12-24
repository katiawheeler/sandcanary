import type { CommandSpec } from "../config/schema.js";
import type { Finding } from "../model.js";
import { installScript } from "./copilot-setup-steps.js";

export function renderCursorEnvironment(commands: readonly CommandSpec[], findings: readonly Finding[]): string {
  const install = installScript(commands, findings);
  return `${JSON.stringify({ install }, null, 2)}\n`;
}
