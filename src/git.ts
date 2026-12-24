import { spawnCommand } from "./exec.js";

export async function gitInfo(root: string): Promise<{ sha: string; repo: string }> {
  const sha = await git(root, ["rev-parse", "HEAD"]);
  const remote = await git(root, ["remote", "get-url", "origin"]);
  return {
    sha: sha || "unknown",
    repo: remote ? remoteToRepo(remote) : root.split("/").filter(Boolean).pop() || "unknown",
  };
}

async function git(root: string, args: string[]): Promise<string> {
  try {
    const result = await spawnCommand("git", ["-C", root, ...args], { timeoutMs: 10_000 });
    if (result.code !== 0) return "";
    return result.stdout.trim();
  } catch {
    return "";
  }
}

export function remoteToRepo(remote: string): string {
  const cleaned = remote.trim().replace(/\.git$/, "");
  const match = /github\.com[:/]([^/\s]+\/[^/\s]+)$/i.exec(cleaned);
  return match?.[1] ?? cleaned;
}
