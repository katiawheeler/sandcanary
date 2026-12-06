import { readFileSync } from "node:fs";
import { dataFile } from "../data-path.js";
import { parseEntries, type AllowEntry } from "./match.js";

export interface CursorDefaultSnapshot {
  source_url: string;
  fetched_at: string;
  entries: string[];
  note: string;
}

export function loadCursorDefault(): CursorDefaultSnapshot {
  return JSON.parse(readFileSync(dataFile("cursor-default.json"), "utf8")) as CursorDefaultSnapshot;
}

export function cursorDefaultEntries(extra: readonly string[] = []): AllowEntry[] {
  const snapshot = loadCursorDefault();
  return parseEntries([...snapshot.entries, ...extra]);
}
