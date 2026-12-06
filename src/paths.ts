import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function resolveProxyBundle(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, "proxy", "index.js"),
    join(here, "..", "proxy", "index.js"),
    join(process.cwd(), "dist", "proxy", "index.js"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error("The sandcanary proxy bundle is missing. Run npm run build.");
}
