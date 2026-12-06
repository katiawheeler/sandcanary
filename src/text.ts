export function parseDuration(value: string): number {
  const match = /^(\d+)\s*(ms|s|m|h)$/.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid duration "${value}". Use a number plus ms, s, m, or h.`);
  }
  const amount = Number(match[1]);
  const unit = match[2];
  if (unit === "ms") return amount;
  if (unit === "s") return amount * 1000;
  if (unit === "m") return amount * 60_000;
  return amount * 3_600_000;
}

export function sanitizeEvidence(text: string, max = 500): string {
  let cleaned = "";
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code === 0x0d) continue;
    if (code === 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a)) continue;
    cleaned += char;
  }
  const flat = cleaned.length > max * 4 ? cleaned.slice(-max * 4) : cleaned;
  if (flat.length <= max) return flat;
  return flat.slice(-max);
}

export function unifiedDiff(filePath: string, before: string, after: string): string {
  if (before === after) return "";
  const a = before.split("\n");
  const b = after.split("\n");
  const keep = lcs(a, b);
  const lines = [`--- ${filePath}`, `+++ ${filePath}.proposed`];
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < a.length || j < b.length) {
    if (k < keep.length && i === keep[k][0] && j === keep[k][1]) {
      lines.push(` ${a[i]}`);
      i += 1;
      j += 1;
      k += 1;
      continue;
    }
    const nextA = k < keep.length ? keep[k][0] : a.length;
    const nextB = k < keep.length ? keep[k][1] : b.length;
    while (i < nextA) {
      lines.push(`-${a[i]}`);
      i += 1;
    }
    while (j < nextB) {
      lines.push(`+${b[j]}`);
      j += 1;
    }
  }
  return lines.join("\n");
}

function lcs(a: string[], b: string[]): Array<[number, number]> {
  const width = b.length + 1;
  const dp = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const at = i * width + j;
      dp[at] = a[i] === b[j] ? dp[at + width + 1] + 1 : Math.max(dp[at + width], dp[at + 1]);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

export function shellJoin(parts: readonly string[]): string {
  return parts.map((part) => part.trim()).filter((part) => part.length > 0).join(" && ");
}

export function majorVersion(value: string): string | null {
  const match = /(\d+)/.exec(value.trim().replace(/^v/i, ""));
  return match?.[1] ?? null;
}

export function shortSha(sha: string): string {
  if (sha === "unknown") return sha;
  return sha.slice(0, 7);
}
