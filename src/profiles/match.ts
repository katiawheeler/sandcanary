export type EntryKind = "domain" | "wildcard" | "ip" | "url";

export interface AllowEntry {
  raw: string;
  kind: EntryKind;
  host: string;
  scheme: string | null;
  path: string | null;
}

export interface AccessRequest {
  host: string;
  port: number;
  method: "CONNECT" | "HTTP";
  scheme: string | null;
  path: string | null;
}

export interface AccessDecision {
  allowed: boolean;
  matched: string | null;
  /** A path-limited entry names this host, but CONNECT does not reveal the path. */
  partial: boolean;
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;

export function normalizeHost(host: string): string {
  let value = host.trim().toLowerCase();
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    value = end >= 0 ? value.slice(1, end) : value;
  }
  if (value.endsWith(".")) value = value.slice(0, -1);
  return value;
}

export function isIp(host: string): boolean {
  if (IPV4.test(host)) return true;
  return host.includes(":") && /^[0-9a-f:]+$/i.test(host);
}

export function parseEntry(raw: string): AllowEntry {
  let value = raw.trim();
  let scheme: string | null = null;
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value);
  if (schemeMatch?.[1]) {
    scheme = schemeMatch[1].toLowerCase();
    value = value.slice(schemeMatch[0].length);
  }
  const at = value.indexOf("@");
  if (at >= 0 && !value.startsWith("*.")) value = value.slice(at + 1);
  let path: string | null = null;
  const slash = value.indexOf("/");
  if (slash >= 0) {
    path = value.slice(slash) || "/";
    if (path === "/") path = null;
    value = value.slice(0, slash);
  }
  let host = value;
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    host = end >= 0 ? host.slice(1, end) : host;
  } else {
    const colon = host.lastIndexOf(":");
    if (colon > 0 && /^\d+$/.test(host.slice(colon + 1)) && !host.slice(0, colon).includes(":")) {
      host = host.slice(0, colon);
    }
  }
  host = normalizeHost(host);
  if (host.startsWith("*.")) {
    return { raw, kind: "wildcard", host: host.slice(2), scheme, path };
  }
  if (isIp(host)) return { raw, kind: "ip", host, scheme, path };
  if (path) return { raw, kind: "url", host, scheme, path };
  return { raw, kind: "domain", host, scheme, path: null };
}

export function parseEntries(raw: readonly string[]): AllowEntry[] {
  return raw.map((entry) => parseEntry(entry)).filter((entry) => entry.host.length > 0);
}

export function hostMatchesDomain(host: string, domain: string): boolean {
  const left = normalizeHost(host);
  const right = normalizeHost(domain);
  return left === right || left.endsWith(`.${right}`);
}

export function decide(
  request: AccessRequest,
  entries: readonly AllowEntry[],
  mode: "record" | "enforce",
  never: readonly AllowEntry[] = [],
  recommended: readonly AllowEntry[] = [],
): AccessDecision {
  const host = normalizeHost(request.host);
  const normalized: AccessRequest = { ...request, host };
  if (mode === "record") return { allowed: true, matched: null, partial: false };
  const neverHit = never.find((entry) => entryMatches(normalized, entry) === "yes");
  const recommendedHit = recommended.some((entry) => entryMatches(normalized, entry) === "yes");
  if (neverHit && !recommendedHit) {
    return { allowed: false, matched: neverHit.raw, partial: false };
  }
  for (const entry of entries) {
    if (entryMatches(normalized, entry) === "yes") {
      return { allowed: true, matched: entry.raw, partial: false };
    }
  }
  const partial = entries.find(
    (entry) => entry.kind === "url" && entry.path && hostMatchesDomain(host, entry.host) && request.method === "CONNECT",
  );
  if (partial) return { allowed: false, matched: partial.raw, partial: true };
  return { allowed: false, matched: null, partial: false };
}

export function entryCoversHost(host: string, entries: readonly AllowEntry[]): string | null {
  const decision = decide(
    { host, port: 443, method: "CONNECT", scheme: "https", path: null },
    entries,
    "enforce",
  );
  return decision.allowed ? decision.matched : null;
}

function entryMatches(request: AccessRequest, entry: AllowEntry): "yes" | "no" {
  const host = request.host;
  if (entry.kind === "ip") return host === entry.host ? "yes" : "no";
  if (entry.kind === "wildcard") {
    if (host === entry.host || !host.endsWith(`.${entry.host}`)) return "no";
    return schemeAndPath(request, entry);
  }
  if (!hostMatchesDomain(host, entry.host)) return "no";
  return schemeAndPath(request, entry);
}

function schemeAndPath(request: AccessRequest, entry: AllowEntry): "yes" | "no" {
  if (entry.scheme && request.scheme && !schemeAgrees(entry.scheme, request)) return "no";
  if (!entry.path) return "yes";
  if (request.method === "CONNECT" || !request.path) return "no";
  const wanted = entry.path.endsWith("/") ? entry.path : `${entry.path}/`;
  const path = request.path.startsWith("/") ? request.path : `/${request.path}`;
  const got = path.endsWith("/") ? path : `${path}/`;
  if (got.startsWith(wanted) || path === entry.path.replace(/\/$/, "")) return "yes";
  return "no";
}

function schemeAgrees(entryScheme: string, request: AccessRequest): boolean {
  if (entryScheme === request.scheme) return true;
  if ((entryScheme === "https" || entryScheme === "wss") && request.method === "CONNECT") return true;
  if (entryScheme === "http" && request.method === "HTTP" && request.scheme === "http") return true;
  return false;
}

export function splitHostPort(target: string, fallbackPort: number): { host: string; port: number } {
  if (target.startsWith("[")) {
    const end = target.indexOf("]");
    const host = end >= 0 ? target.slice(1, end) : target;
    const rest = end >= 0 ? target.slice(end + 1) : "";
    const port = rest.startsWith(":") ? Number(rest.slice(1)) : fallbackPort;
    return { host, port: Number.isFinite(port) ? port : fallbackPort };
  }
  const colon = target.lastIndexOf(":");
  if (colon > 0 && /^\d+$/.test(target.slice(colon + 1))) {
    return { host: target.slice(0, colon), port: Number(target.slice(colon + 1)) };
  }
  return { host: target, port: fallbackPort };
}

export function parentDomain(host: string): string | null {
  const normalized = normalizeHost(host);
  if (isIp(normalized)) return null;
  const labels = normalized.split(".");
  if (labels.length < 3) return null;
  return labels.slice(1).join(".");
}
