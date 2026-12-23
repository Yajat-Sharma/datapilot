import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ImportReview } from "@/components/ImportReview";
import { inspectCsv, reviewedFile, readCsvSliceText, sampleSurvey } from "@/lib/importReview";

const csv = (data: string) => new File([data], "export.csv");

describe("Import review", () => {
  it("slices whole records without rewriting UTF-8, quoted newlines or padded codes", async () => {
    const data = 'ID,Name,Amount\r\n004,"München,\n""West""",12.95\r\n';
    const check = await inspectCsv(csv("Seller report\r\n\r\n" + data + ",Grand Total,12.95"));
    expect(check.header).toEqual(["ID", "Name", "Amount"]);
    expect(check.rows).toBe(2);
    expect(check.candidates[0].row).toBe(2);
    expect(await readCsvSliceText(reviewedFile(check, new Set([2])))).toBe(data);
  });

  it("checks European footer totals without rewriting values or changing the decision", async () => {
    const data = "Item;Total\n1;1.200,00\n2;36,00\nSumme;1.336,00\n";
    const check = await inspectCsv(csv(data));
    expect(check.candidates[0].warning).toContain("1.236,00");
    expect(await readCsvSliceText(reviewedFile(check, new Set()))).toBe(data);
  });

  it("keeps the final choice with the user and preserves near matches", async () => {
    const check = await inspectCsv(csv("Date,Description,Value\n,Opening Balance,1\n1,Total Gym,2\n,Statement Summary,3\n"));
    const confirm = vi.fn();
    render(<ImportReview check={check} extracted onCancel={vi.fn()} onConfirm={confirm} />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox", { name: /Opening Balance/ }));
    fireEvent.click(screen.getByRole("button", { name: /Analyze 2 rows/ }));
    expect(confirm).toHaveBeenCalledWith(new Set([3]));
  });

  it("doesn't cut up a plain single-column file", async () => {
    const check = await inspectCsv(csv('Name\n"West, Ltd."\nEast\n'));
    expect(check.headerStart).toBe(0);
    expect(check.candidates).toEqual([]);
  });

  it("includes exactly one duplicate in the 48-response sample", async () => {
    const data = (await readCsvSliceText(sampleSurvey())).split("\n").slice(1);
    expect(data).toHaveLength(48);
    expect(new Set(data).size).toBe(47);
  });
});
