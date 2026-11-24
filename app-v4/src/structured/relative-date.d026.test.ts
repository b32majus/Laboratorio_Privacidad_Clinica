import { describe, expect, it } from "vitest";
import { relativeStructuredDateColumn } from "./date-age";
import type { StructuredGrid } from "./grid";

const grid: StructuredGrid = {
  headers: ["NHC", "Fecha_Visita", "Fecha_Analitica"],
  rows: [
    ["P1", "2024-03-02", "2024-03-04"],
    ["P2", "01/01/2025", "31/12/2024"],
    ["P1", "29/02/2024", "28/02/2024"],
    ["P2", "2025-01-11", "2025-01-11"],
    ["P1", null, "2024-03-05"],
    ["P2", null, null],
  ],
};
const value = (value: string) => ({ kind: "transformed", value });
describe("D026 relative clinical dates, policy-independent operator", () => {
  it("anchors to the earliest observed reference date per patient, regardless of row order", () => {
    const before = JSON.stringify(grid);
    expect(relativeStructuredDateColumn(grid, 0, 1, 1)).toEqual([
      value("2"),
      value("0"),
      value("0"),
      value("10"),
      { kind: "absent" },
      { kind: "absent" },
    ]);
    expect(relativeStructuredDateColumn(grid, 0, 1, 2)).toEqual([
      value("4"),
      value("-1"),
      value("-1"),
      value("10"),
      value("5"),
      { kind: "absent" },
    ]);
    expect(JSON.stringify(grid)).toBe(before);
    const reversed = { ...grid, rows: [...grid.rows].reverse() };
    expect(relativeStructuredDateColumn(reversed, 0, 1, 2)).toEqual(
      [...relativeStructuredDateColumn(grid, 0, 1, 2)].reverse()
    );
  });
  it("blocks all nonblank targets for an invalid reference within that patient only", () => {
    const input = {
      ...grid,
      rows: [
        ["P1", "2024-02-30", "2024-03-04"],
        ["P1", "2024-03-02", "2024-03-03"],
        ["P2", "2024-03-01", "2024-03-02"],
        ["P1", null, null],
      ],
    };
    const result = relativeStructuredDateColumn(input, 0, 1, 2);
    expect(result.map((r) => r.kind)).toEqual([
      "review-required",
      "review-required",
      "transformed",
      "absent",
    ]);
    expect(result[2]).toEqual(value("1"));
    expect(JSON.stringify(result)).not.toMatch(/2024|P1|P2/);
  });
  it("fails closed without a valid patient or reference or target, preserving blanks", () => {
    const input = {
      ...grid,
      rows: [
        ["P1", null, "2024-03-04"],
        [null, "2024-03-02", "2024-03-02"],
        [true, "2024-03-02", "2024-03-02"],
        [" ", "2024-03-02", "2024-03-02"],
        ["P2", "2024-03-01", "31/02/2024"],
        [null, null, null],
      ],
    };
    expect(relativeStructuredDateColumn(input, 0, 1, 2).map((r) => r.kind)).toEqual([
      "review-required",
      "review-required",
      "review-required",
      "review-required",
      "review-required",
      "absent",
    ]);
  });
  it("rejects absent, invalid or conflicting column authority", () => {
    for (const [patient, reference, target] of [
      [-1, 1, 2],
      [0, 3, 2],
      [0, 1, 1.5],
      [0, 0, 2],
      [0, 1, 0],
    ] as const)
      expect(() => relativeStructuredDateColumn(grid, patient, reference, target)).toThrow();
  });
  it("uses UTC calendar days with literal early years", () => {
    const input = {
      ...grid,
      rows: [
        ["P1", "0004-02-28", "01/03/0004"],
        ["P1", "0004-02-29", "0004-02-29"],
      ],
    };
    expect(relativeStructuredDateColumn(input, 0, 1, 2)).toEqual([value("2"), value("1")]);
  });
});
