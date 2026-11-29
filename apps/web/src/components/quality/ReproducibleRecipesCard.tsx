"use client";

import { useEffect, useState } from "react";
import { BookmarkPlus, Code2, Download, FileCode2, Play, Trash2 } from "lucide-react";
import { fetchCleaningRecipe } from "@/lib/api";
import { deleteSavedRecipe, loadSavedRecipes, saveCleaningRecipe } from "@/lib/recipes";
import type {
  CleaningOperation,
  CleaningRecipeResponse,
  SavedCleaningRecipe,
} from "@/types/quality";

interface ReproducibleRecipesCardProps {
  datasetId: string;
  filename: string;
  columns: string[];
  currentVersion: number;
  onQueueBatch: (operations: CleaningOperation[]) => void;
}

function slugifyFilename(name: string): string {
  const base = name.replace(/\.[^.]+$/, "");
  return base.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "dataset";
}

function triggerDownload(content: string, downloadName: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = downloadName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function ReproducibleRecipesCard({
  datasetId,
  filename,
  columns,
  currentVersion,
  onQueueBatch,
}: ReproducibleRecipesCardProps) {
  const [recipe, setRecipe] = useState<CleaningRecipeResponse | null>(null);
  const [recipeError, setRecipeError] = useState<string | null>(null);
  const [showPython, setShowPython] = useState(false);
  const [recipeName, setRecipeName] = useState(() => `${filename.replace(/\.[^.]+$/, "")} Recipe`);
  const [savedRecipes, setSavedRecipes] = useState<SavedCleaningRecipe[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setSavedRecipes(loadSavedRecipes());
  }, []);

  useEffect(() => {
    setRecipeName(`${filename.replace(/\.[^.]+$/, "")} Recipe`);
  }, [filename]);

  useEffect(() => {
    if (currentVersion <= 0) {
      setRecipe(null);
      setRecipeError(null);
      return;
    }

    const controller = new AbortController();
    fetchCleaningRecipe(datasetId, controller.signal)
      .then((res) => {
        setRecipe(res);
        setRecipeError(null);
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === "AbortError") return;
        setRecipeError(
          err instanceof Error ? err.message : "Could not load reproducible recipe."
        );
      });

    return () => controller.abort();
  }, [datasetId, currentVersion]);

  const handleSaveRecipe = () => {
    if (!recipe || recipe.operations.length === 0) return;
    const cleanName = recipeName.trim() || `${filename} Recipe`;
    const next = saveCleaningRecipe(cleanName, filename, columns, recipe.operations);
    setSavedRecipes(next);
    setFeedback(`Saved "${cleanName}" (${recipe.operations.length} step(s)) for future files.`);
  };

  const handleReplay = (saved: SavedCleaningRecipe) => {
    const columnSet = new Set(columns);
    const matchingOps = saved.operations.filter(
      (op) => op.columns.length === 0 || op.columns.every((col) => columnSet.has(col))
    );
    if (matchingOps.length === 0) {
      setFeedback(`None of "${saved.name}" steps match the columns in ${filename}.`);
      return;
    }
    onQueueBatch(matchingOps);
    setFeedback(
      `Queued ${matchingOps.length} of ${saved.operations.length} step(s) from "${saved.name}". Review & click Preview Changes.`
    );
  };

  const handleDeleteSaved = (recipeId: string) => {
    setSavedRecipes(deleteSavedRecipe(recipeId));
  };

  const hasCurrentRecipe = Boolean(recipe && recipe.operations.length > 0);
  const slug = slugifyFilename(filename);

  return (
    <section
      aria-labelledby="reproducible-recipes-heading"
      className="rounded-3xl border border-black/8 bg-white p-6 shadow-[var(--shadow-card)] sm:p-7"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="inline-flex size-8 items-center justify-center rounded-xl bg-[#f5f5f7] text-[#0071e3]"
          >
            <FileCode2 className="size-4" />
          </span>
          <div>
            <h2
              id="reproducible-recipes-heading"
              className="text-base font-semibold text-[#1d1d1f]"
            >
              Reproducible Pipeline &amp; Python Code Export
            </h2>
            <p className="text-xs text-[#6e6e73]">
              Turn applied fixes into a deterministic Pandas script or save as a reusable recipe for
              monthly CSV drops.
            </p>
          </div>
        </div>
      </div>

      {recipeError && (
        <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
          {recipeError}
        </div>
      )}

      {hasCurrentRecipe && recipe ? (
        <div className="mt-4 rounded-2xl border border-black/8 bg-[#fbfbfd] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#1d1d1f]">
                Active Pipeline (v0 → v{recipe.current_version})
              </p>
              <p className="mt-0.5 text-xs text-[#6e6e73]">{recipe.summary}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  triggerDownload(
                    recipe.python_script,
                    `${slug}_cleaning_recipe.py`,
                    "text/x-python;charset=utf-8"
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1d1d1f] px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-black"
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>Export Python (.py)</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  triggerDownload(
                    JSON.stringify(
                      {
                        source_filename: recipe.filename,
                        operations: recipe.operations,
                      },
                      null,
                      2
                    ),
                    `${slug}_recipe.json`,
                    "application/json;charset=utf-8"
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#1d1d1f] transition hover:border-black/25"
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>Export Recipe (.json)</span>
              </button>

              <button
                type="button"
                aria-expanded={showPython}
                onClick={() => setShowPython((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-xs font-medium text-[#0071e3] transition hover:border-[#0071e3]"
              >
                <Code2 className="size-3.5" aria-hidden="true" />
                <span>{showPython ? "Hide Script" : "View Script"}</span>
              </button>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-black/6 pt-3">
            <label htmlFor="save-recipe-name" className="sr-only">
              Recipe name
            </label>
            <input
              id="save-recipe-name"
              type="text"
              value={recipeName}
              onChange={(e) => setRecipeName(e.target.value)}
              placeholder="Recipe name (e.g. Monthly Sales Clean)"
              className="min-w-[200px] flex-1 rounded-xl border border-black/10 bg-white px-3 py-1.5 text-xs text-[#1d1d1f]"
            />
            <button
              type="button"
              onClick={handleSaveRecipe}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#0071e3]/30 bg-white px-3.5 py-1.5 text-xs font-medium text-[#0071e3] transition hover:bg-[#0071e3] hover:text-white"
            >
              <BookmarkPlus className="size-3.5" aria-hidden="true" />
              <span>Save Recipe for Future Files</span>
            </button>
          </div>

          {showPython && (
            <pre className="mt-3 max-h-72 overflow-auto rounded-xl border border-black/8 bg-[#1d1d1f] p-4 text-[11px] leading-relaxed text-[#f5f5f7]">
              <code>{recipe.python_script}</code>
            </pre>
          )}
        </div>
      ) : (
        <div className="mt-4 rounded-2xl border border-dashed border-black/10 bg-[#fbfbfd] p-4 text-xs text-[#6e6e73]">
          Apply at least one cleaning operation to unlock standalone Pandas Python code export and
          saving this pipeline as a reusable recipe.
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900"
        >
          {feedback}
        </div>
      )}

      {savedRecipes.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#6e6e73]">
            Saved Recipes ({savedRecipes.length}) — 1-Click Replay
          </h3>
          <ul className="mt-2.5 space-y-2">
            {savedRecipes.map((saved) => {
              const colSet = new Set(columns);
              const matchCount = saved.operations.filter(
                (op) => op.columns.length === 0 || op.columns.every((c) => colSet.has(c))
              ).length;

              return (
                <li
                  key={saved.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/8 bg-[#fbfbfd] px-4 py-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#1d1d1f]">{saved.name}</p>
                    <p className="mt-0.5 text-[11px] text-[#6e6e73]">
                      {saved.operations.length} step(s) from {saved.source_filename} • {matchCount}/
                      {saved.operations.length} match current columns
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={matchCount === 0}
                      onClick={() => handleReplay(saved)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0071e3] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#0062c4] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Play className="size-3" aria-hidden="true" />
                      <span>Queue Recipe</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSaved(saved.id)}
                      aria-label={`Delete recipe ${saved.name}`}
                      className="rounded-full border border-black/10 bg-white p-1.5 text-[#6e6e73] transition hover:text-rose-600"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
