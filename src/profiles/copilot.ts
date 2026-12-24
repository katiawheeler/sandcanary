import { readFileSync } from "node:fs";
import { dataFile } from "../data-path.js";
import { parseEntries, type AllowEntry } from "./match.js";

export interface CopilotSnapshot {
  source_url: string;
  fetched_at: string;
  section: string;
  entries: string[];
}

const STALE_MS = 90 * 24 * 60 * 60 * 1000;

export function loadCopilotSnapshot(): CopilotSnapshot {
  return JSON.parse(readFileSync(dataFile("copilot-recommended.json"), "utf8")) as CopilotSnapshot;
}

export function copilotRecommendedEntries(snapshot: CopilotSnapshot = loadCopilotSnapshot()): AllowEntry[] {
  return parseEntries(snapshot.entries);
}

export function snapshotAgeDays(snapshot: CopilotSnapshot, now: Date): number {
  const fetched = Date.parse(snapshot.fetched_at);
  if (!Number.isFinite(fetched)) return Number.POSITIVE_INFINITY;
  return Math.floor((now.getTime() - fetched) / (24 * 60 * 60 * 1000));
}

export function snapshotStaleWarning(snapshot: CopilotSnapshot, now: Date): string | null {
  const fetched = Date.parse(snapshot.fetched_at);
  if (!Number.isFinite(fetched) || now.getTime() - fetched > STALE_MS) {
    return `Copilot recommended allowlist snapshot was fetched ${snapshot.fetched_at}, more than 90 days ago. Run npm run update-allowlist.`;
  }
  return null;
}
