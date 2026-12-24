import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCopilotRecommendedDoc } from "../src/profiles/parse-allowlist-doc.js";

const SOURCE_URL = "https://docs.github.com/en/copilot/reference/copilot-allowlist-reference";
const RAW_CANDIDATES = [
  "https://raw.githubusercontent.com/github/docs/main/content/copilot/reference/copilot-allowlist-reference.md",
  "https://raw.githubusercontent.com/github/docs/main/content/copilot/reference/copilot-allowlist-reference.md?plain=1",
];

async function main(): Promise<void> {
  let markdown = "";
  let used = "";
  for (const url of RAW_CANDIDATES) {
    const response = await fetch(url);
    if (!response.ok) continue;
    markdown = await response.text();
    used = url;
    if (markdown.includes("Copilot in the cloud recommended allowlist")) break;
  }
  if (!markdown) throw new Error("Could not download the Copilot allowlist reference.");
  const entries = parseCopilotRecommendedDoc(markdown);
  if (entries.length < 20) {
    throw new Error(`Only parsed ${entries.length} entries from ${used}. Refusing to overwrite the snapshot.`);
  }
  const document = {
    source_url: SOURCE_URL,
    source_raw: used,
    fetched_at: new Date().toISOString().slice(0, 10),
    section: "Copilot in the cloud recommended allowlist",
    entries,
  };
  const path = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "copilot-recommended.json");
  writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`);
  process.stdout.write(`Wrote ${entries.length} entries to ${path}\n`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
