import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decide, entryCoversHost, parseEntries, parseEntry } from "../../src/profiles/match.js";
import { loadCopilotSnapshot } from "../../src/profiles/copilot.js";

const connect = (host: string) => ({ host, port: 443, method: "CONNECT" as const, scheme: "https", path: null });

describe("allowlist matching", () => {
  it("matches a domain and its subdomains, not a sibling", () => {
    const entries = parseEntries(["github.com"]);
    expect(decide(connect("github.com"), entries, "enforce").allowed).toBe(true);
    expect(decide(connect("api.github.com"), entries, "enforce").allowed).toBe(true);
    expect(decide(connect("github.com.evil.test"), entries, "enforce").allowed).toBe(false);
  });

  it("matches wildcard entries against subdomains only", () => {
    const entries = parseEntries(["*.docker.io"]);
    expect(decide(connect("registry-1.docker.io"), entries, "enforce").allowed).toBe(true);
    expect(decide(connect("docker.io"), entries, "enforce").allowed).toBe(false);
    expect(decide(connect("notdocker.io"), entries, "enforce").allowed).toBe(false);
  });

  it("matches IP literals exactly", () => {
    const entries = parseEntries(["168.63.129.16"]);
    expect(decide(connect("168.63.129.16"), entries, "enforce").allowed).toBe(true);
    expect(decide(connect("168.63.129.17"), entries, "enforce").allowed).toBe(false);
    expect(parseEntry("168.63.129.16").kind).toBe("ip");
  });

  it("applies path limits to plain HTTP and not to CONNECT", () => {
    const entries = parseEntries(["uploads.github.com/copilot/chat/attachments/"]);
    expect(
      decide(
        { host: "uploads.github.com", port: 80, method: "HTTP", scheme: "http", path: "/copilot/chat/attachments/x" },
        entries,
        "enforce",
      ).allowed,
    ).toBe(true);
    expect(
      decide(
        { host: "uploads.github.com", port: 80, method: "HTTP", scheme: "http", path: "/other" },
        entries,
        "enforce",
      ).allowed,
    ).toBe(false);
    expect(decide(connect("uploads.github.com"), entries, "enforce").allowed).toBe(false);
  });

  it("lets never_allow win over a custom entry, not over the recommended list", () => {
    const custom = parseEntries(["paste.example"]);
    const never = parseEntries(["*.paste.example", "paste.example"]);
    const recommended = parseEntries(["registry.npmjs.org"]);
    expect(decide(connect("paste.example"), custom, "enforce", never, []).allowed).toBe(false);
    expect(decide(connect("registry.npmjs.org"), recommended, "enforce", never, recommended).allowed).toBe(true);
  });

  it("checks published Copilot entries", () => {
    const snapshot = loadCopilotSnapshot();
    const entries = parseEntries(snapshot.entries);
    expect(snapshot.entries.length).toBeGreaterThan(50);
    expect(entryCoversHost("registry.npmjs.org", entries)).toBeTruthy();
    expect(entryCoversHost("files.pythonhosted.org", entries)).toBeTruthy();
    expect(entryCoversHost("pythonhosted.org", entries)).toBeNull();
    expect(entryCoversHost("auth.docker.io", entries)).toBeTruthy();
    expect(entryCoversHost("registry-1.docker.io", entries)).toBeTruthy();
    expect(entryCoversHost("docker.io", entries)).toBeNull();
    expect(entryCoversHost("168.63.129.16", entries)).toBeTruthy();
    expect(entryCoversHost("github.com", entries)).toBeNull();
    expect(entryCoversHost("wordpress.org", entries)).toBeNull();
    expect(snapshot.fetched_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const raw = readFileSync("data/copilot-recommended.json", "utf8");
    expect(raw).toContain("source_url");
  });
});
