import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { ConfigError, parseConfig, type Config } from "./schema.js";

export function loadConfig(path: string): Config {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Could not read ${path}. ${message}`);
  }
  return parseConfigDocument(text, path);
}

export function parseConfigDocument(text: string, path = ".github/sandcanary.yml"): Config {
  let document: unknown;
  try {
    document = parse(text, { version: "1.2" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Could not parse ${path} as YAML. ${message}`);
  }
  if (document === null || document === undefined) return parseConfig({});
  if (typeof document !== "object") {
    throw new ConfigError(`${path} must be a YAML mapping.`);
  }
  return parseConfig(document);
}
