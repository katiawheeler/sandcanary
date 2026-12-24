import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { OutputFormat } from "../config/schema.js";
import { unifiedDiff } from "../text.js";

export interface GeneratedFile {
  format: OutputFormat;
  filename: string;
  body: string;
  repoPath: string | null;
}

export interface WriteResult {
  path: string;
  note: string;
}

export function writeGenerated(
  root: string,
  outDir: string,
  files: readonly GeneratedFile[],
  options: { write: boolean; force: boolean },
): WriteResult[] {
  const results: WriteResult[] = [];
  const absoluteOut = join(root, outDir);
  mkdirSync(absoluteOut, { recursive: true });
  for (const file of files) {
    const outPath = join(absoluteOut, file.filename);
    writeFileSync(outPath, file.body);
    results.push({ path: outPath, note: `wrote ${outDir}/${file.filename}` });
    if (!options.write || !file.repoPath) continue;
    const destination = join(root, file.repoPath);
    if (!existsSync(destination)) {
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file.body);
      results.push({ path: destination, note: `wrote ${file.repoPath}` });
      continue;
    }
    const current = readFileSync(destination, "utf8");
    if (current === file.body) {
      results.push({ path: destination, note: `${file.repoPath} already matches` });
      continue;
    }
    if (options.force) {
      writeFileSync(destination, file.body);
      results.push({ path: destination, note: `overwrote ${file.repoPath}` });
      continue;
    }
    const proposed = `${destination}.proposed`;
    writeFileSync(proposed, file.body);
    const diff = unifiedDiff(file.repoPath, current, file.body);
    results.push({
      path: proposed,
      note: `${file.repoPath} exists. Wrote ${file.repoPath}.proposed. Pass --force to overwrite.\n${diff}`,
    });
  }
  return results;
}
