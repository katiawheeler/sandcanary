import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function dataFile(name: string): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "..", "..", "data", name),
    join(here, "..", "data", name),
    join(here, "..", "..", "..", "data", name),
    join(process.cwd(), "data", name),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`sandcanary data file ${name} was not found.`);
}
