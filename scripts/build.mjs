import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });

function ncc(entry, out) {
  const result = spawnSync(
    "npx",
    ["--no-install", "ncc", "build", entry, "-o", out, "--license", "licenses.txt"],
    { stdio: "inherit" },
  );
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

ncc("src/action/main.ts", "dist");
ncc("src/cli.ts", "dist/cli");
ncc("src/rehearse/proxy-entry.ts", "dist/proxy");
