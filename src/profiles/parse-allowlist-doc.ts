const SECTION = /^##\s+.*recommended allowlist\s*$/im;

/** Pull host entries out of GitHub's published allowlist reference. */
export function parseCopilotRecommendedDoc(markdown: string): string[] {
  const start = markdown.search(SECTION);
  if (start < 0) {
    throw new Error('The Copilot allowlist reference has no "Copilot in the cloud recommended allowlist" section.');
  }
  const rest = markdown.slice(start + markdown.slice(start).indexOf("\n") + 1);
  const next = rest.search(/^##\s+/m);
  const body = next >= 0 ? rest.slice(0, next) : rest;
  const entries: string[] = [];
  for (const match of body.matchAll(/`([^`\n]+)`/g)) {
    const value = match[1]?.trim();
    if (!value || value.includes(" ")) continue;
    entries.push(value);
  }
  return [...new Set(entries)];
}
