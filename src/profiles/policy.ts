import type { Config, Vendor } from "../config/schema.js";
import { copilotRecommendedEntries } from "./copilot.js";
import { cursorDefaultEntries } from "./cursor.js";
import { parseEntries, type AllowEntry } from "./match.js";

export interface TargetPolicy {
  target: Vendor;
  mode: "allow-all" | "enforce";
  entries: AllowEntry[];
  never: AllowEntry[];
  recommended: AllowEntry[];
}

export function policyFor(config: Config, target: Vendor, extra: readonly string[] = []): TargetPolicy {
  const never = parseEntries(config.network.never_allow);
  const recommended = target === "copilot" && config.profiles.copilot.recommended_allowlist ? copilotRecommendedEntries() : [];
  if (target === "cursor" && config.profiles.cursor.network_mode === "allow-all") {
    return { target, mode: "allow-all", entries: [], never, recommended: [] };
  }
  const raw = [...config.network.allowlist, ...extra];
  if (target === "copilot" && config.profiles.copilot.recommended_allowlist) {
    raw.unshift(...recommended.map((entry) => entry.raw));
  }
  if (target === "cursor") {
    raw.push(...config.profiles.cursor.always_reachable);
    if (config.profiles.cursor.network_mode === "default+allowlist") {
      raw.push(...cursorDefaultEntries(config.profiles.cursor.default_allowlist).map((entry) => entry.raw));
    }
  }
  return {
    target,
    mode: "enforce",
    entries: parseEntries(raw),
    never,
    recommended,
  };
}
