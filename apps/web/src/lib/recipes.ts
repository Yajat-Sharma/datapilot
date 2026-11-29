import type { CleaningOperation, SavedCleaningRecipe } from "@/types/quality";

const RECIPES_STORAGE_KEY = "datapilot_cleaning_recipes_v1";
const MAX_SAVED_RECIPES = 10;

export function loadSavedRecipes(): SavedCleaningRecipe[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECIPES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCleaningRecipe(
  name: string,
  sourceFilename: string,
  columns: string[],
  operations: CleaningOperation[]
): SavedCleaningRecipe[] {
  const existing = loadSavedRecipes();
  const nextRecipe: SavedCleaningRecipe = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || `${sourceFilename} Recipe`,
    source_filename: sourceFilename,
    columns_signature: columns,
    operations,
    created_at: new Date().toISOString(),
  };

  const updated = [nextRecipe, ...existing].slice(0, MAX_SAVED_RECIPES);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(RECIPES_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage quota errors.
    }
  }
  return updated;
}

export function deleteSavedRecipe(recipeId: string): SavedCleaningRecipe[] {
  const updated = loadSavedRecipes().filter((r) => r.id !== recipeId);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(RECIPES_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage access errors.
    }
  }
  return updated;
}
