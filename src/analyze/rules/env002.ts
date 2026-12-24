import { matchRecipe } from "../recipes.js";
import { finding, type Finding } from "../../model.js";

export function upgradeRuntimeDownloads(findings: readonly Finding[], commandRuns: ReadonlyMap<string, string>): Finding[] {
  return findings.map((item) => {
    if (item.code !== "ENV001" || !item.host) return item;
    const run = item.command ? commandRuns.get(item.command) ?? item.command : "";
    const recipe = matchRecipe(item.host, `${item.command ?? ""} ${run}`);
    if (!recipe) return item;
    return finding({
      ...item,
      code: "ENV002",
      name: "runtime-download",
      severity: "warning",
      evidence: `${item.evidence} (recipe: ${recipe.id})`,
      fix: [
        { kind: "move_to_setup", run: recipe.prewarm, detail: recipe.title },
        { kind: "allowlist", host: item.host },
      ],
    });
  });
}
