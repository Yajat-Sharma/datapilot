import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateMonthlyCheckResponse, MonthlyCheckReport, CheckStatus } from "@/types/monthly";
import type { RunDatasetStatsSnapshot } from "@/types/contracts";
import type { DatasetStateResponse } from "@/types/quality";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/lib/account", () => ({
  useAccount: () => ({ status: "disabled", session: null, me: null, meError: null }),
  planUploadLimit: (_account: unknown, free: number) => free,
  refreshAccount: vi.fn(),
  signOut: vi.fn(),
}));

import HomePage from "@/app/page";
import { SaveMonthlyCheckCard } from "@/components/monthly/SaveMonthlyCheckCard";
import { MonthlyCheckView } from "@/components/monthly/MonthlyCheckView";
import { getMonthlyCheck, loadMonthlyChecks, saveNewMonthlyCheck } from "@/lib/monthlyChecks";

const SNAPSHOT_JAN: RunDatasetStatsSnapshot = {
  row_count: 4,
  column_count: 3,
  missing_percentage: 0,
  duplicate_row_count: 0,
  schema_columns: [],
  numeric_stats: {},
};
const SNAPSHOT_FEB: RunDatasetStatsSnapshot = { ...SNAPSHOT_JAN, row_count: 5 };

const CREATED: CreateMonthlyCheckResponse = {
  definition: {
    name: "Sales export",
    rules: [],
    expected_schema: [],
    monitored_kpi_columns: ["revenue"],
    recipe: [
      { operation_type: "trim_whitespace", columns: ["region"], params: {} },
      { operation_type: "remove_duplicates", columns: [], params: {} },
    ] as unknown as CreateMonthlyCheckResponse["definition"]["recipe"],
  },
  baseline: SNAPSHOT_JAN,
  baseline_label: "jan.csv",
};

function report(status: CheckStatus): MonthlyCheckReport {
  return {
    dataset_id: "ds-feb",
    filename: "feb.csv",
    status,
    headline: status === "broken" ? "Something broke: Column region is missing." : "Worth a look: 2 things changed since jan.csv.",
    highlights: [
      { level: "warning", text: "Revenue total fell 50% (800 → 400)." },
      { level: "info", text: "Rows: 4 → 5 (+25%)." },
    ],
    recipe_steps: [
      { description: "Trim spaces in region", applied: false, note: "Skipped: region is not in this file." },
      { description: "Remove duplicate rows", applied: true, note: null },
    ],
    dataset_version: 1,
    row_count: 5,
    column_count: 3,
    rule_results: [],
    schema_drift: {
      has_baseline: true,
      baseline_label: "jan.csv",
      added_columns: [],
      removed_columns: status === "broken" ? ["region"] : [],
      potential_renames: [],
      type_changes: [],
      missing_rate_increases: [],
      has_drift: status === "broken",
      summary: "",
    },
    regression: {
      has_previous_run: true,
      previous_run_id: null,
      previous_run_label: "jan.csv",
      row_count_before: 4,
      row_count_after: 5,
      row_count_delta: 1,
      row_count_delta_pct: 25,
      missing_pct_before: 0,
      missing_pct_after: 0,
      missing_pct_delta: 0,
      duplicate_count_before: 0,
      duplicate_count_after: 0,
      duplicate_count_delta: 0,
      numeric_distribution_changes: [],
      kpi_changes: [],
      summary: "",
    },
    snapshot: SNAPSHOT_FEB,
    snapshot_label: "feb.csv",
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
}

const DATASET_STATE = {
  dataset_id: "ds-jan",
  filename: "jan.csv",
  current_version: 2,
} as unknown as DatasetStateResponse;

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("Monthly checks", () => {
  it("saves a check from the workspace and stores it in this browser", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (urlOf(input).endsWith("/api/monthly-checks")) return json(CREATED);
      throw new Error(`unexpected ${urlOf(input)}`);
    });

    render(<SaveMonthlyCheckCard datasetState={DATASET_STATE} />);
    fireEvent.click(screen.getByRole("button", { name: /Save as a monthly check/i }));
    expect(screen.getByLabelText("Name")).toHaveValue("jan");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Sales export" } });
    fireEvent.click(screen.getByRole("button", { name: /Save check/i }));

    expect(await screen.findByText(/Saved “Sales export” with 2 fixes/)).toBeInTheDocument();
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(body).toEqual({ dataset_id: "ds-jan", name: "Sales export" });

    const [stored] = loadMonthlyChecks();
    expect(stored.name).toBe("Sales export");
    expect(stored.source).toEqual({ kind: "csv" });
    expect(screen.getByRole("link", { name: /View this check/i })).toHaveAttribute(
      "href",
      `/monthly?check=${stored.id}`
    );
  });

  it("lists saved checks on the home page", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      json({ status: "ok", max_upload_mb: 10, pro_max_upload_mb: 25, billing_enabled: false })
    );
    const check = saveNewMonthlyCheck(CREATED, { kind: "csv" });

    render(<HomePage />);
    expect(await screen.findByRole("heading", { name: /Your monthly checks/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Sales export/i })).toHaveAttribute(
      "href",
      `/monthly?check=${check.id}`
    );
  });

  it("shows a not-found state for a check this browser doesn't have", async () => {
    window.history.replaceState(null, "", "/monthly?check=nope");
    render(<MonthlyCheckView />);
    expect(await screen.findByRole("heading", { name: /Monthly check not found/i })).toBeInTheDocument();
  });

  async function runWith(status: CheckStatus) {
    const check = saveNewMonthlyCheck(CREATED, { kind: "csv" });
    window.history.replaceState(null, "", `/monthly?check=${check.id}`);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = urlOf(input);
      if (url.endsWith("/api/upload")) {
        return json({
          dataset_id: "ds-feb",
          filename: "feb.csv",
          file_size_bytes: 10,
          row_count: 5,
          column_count: 3,
          columns: ["a", "b", "c"],
          preview_rows: [],
        });
      }
      if (url.endsWith("/api/monthly-checks/run")) return json(report(status));
      throw new Error(`unexpected ${url}`);
    });

    render(<MonthlyCheckView />);
    const input = (await screen.findByLabelText(/Choose or drop a CSV or Excel file/i)) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["a,b,c\n"], "feb.csv", { type: "text/csv" })] } });
    await screen.findByRole("heading", { name: /What changed/i });
    return { check, fetchSpy };
  }

  it("runs a check on this month's file and renders the highlights", async () => {
    const { check, fetchSpy } = await runWith("worth_a_look");

    const runCall = fetchSpy.mock.calls.find(([input]) => urlOf(input).endsWith("/run"));
    const sent = JSON.parse(String(runCall?.[1]?.body));
    expect(sent.previous).toEqual(SNAPSHOT_JAN);
    expect(sent.previous_label).toBe("jan.csv");

    expect(screen.getByText("Revenue total fell 50% (800 → 400).")).toBeInTheDocument();
    expect(screen.getByText("Skipped: region is not in this file.")).toBeInTheDocument();
    expect(screen.getByText(/Re-applied 1 of 2 automatically/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Download cleaned CSV/i })).toHaveAttribute(
      "href",
      expect.stringContaining("ds-feb")
    );
    expect(screen.queryByRole("button", { name: /Use this file as next month’s baseline/i })).toBeNull();

    // The file becomes next month's comparison point.
    const stored = getMonthlyCheck(check.id)!;
    expect(stored.baseline_label).toBe("feb.csv");
    expect(stored.history[0]).toMatchObject({ filename: "feb.csv", status: "worth_a_look" });
  });

  it("keeps the old baseline when something broke, until the user opts in", async () => {
    const { check } = await runWith("broken");

    expect(getMonthlyCheck(check.id)!.baseline_label).toBe("jan.csv");
    fireEvent.click(screen.getByRole("button", { name: /Use this file as next month’s baseline/i }));
    await waitFor(() => expect(getMonthlyCheck(check.id)!.baseline_label).toBe("feb.csv"));
    expect(screen.getByText(/next month is compared with feb.csv/i)).toBeInTheDocument();
  });
});
