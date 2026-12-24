import { readFileSync } from "node:fs";
import { dataFile } from "../data-path.js";
import { hostMatchesDomain } from "../profiles/match.js";

export interface RecipeHost {
  host: string;
  requires_command?: boolean;
}

export interface Recipe {
  id: string;
  hosts: RecipeHost[];
  command_pattern: string;
  prewarm: string;
  title: string;
}

interface RecipeFile {
  recipes: Recipe[];
}

export function loadRecipes(): Recipe[] {
  const file = JSON.parse(readFileSync(dataFile("downloaders.json"), "utf8")) as RecipeFile;
  return file.recipes;
}

export function matchRecipe(host: string, command: string, recipes: readonly Recipe[] = loadRecipes()): Recipe | null {
  for (const recipe of recipes) {
    const commandHit = new RegExp(recipe.command_pattern, "i").test(command);
    for (const entry of recipe.hosts) {
      if (!hostMatchesDomain(host, entry.host)) continue;
      if (entry.requires_command && !commandHit) continue;
      return recipe;
    }
  }
  return null;
}
