import { describe, expect, it } from "vitest";
import {
  createStructuredConfiguration,
  overrideColumnClass,
  applyStructuredBulkClasses,
} from "./configuration";
import { deriveClinicalPreservationCandidates } from "./clinical-preservation.d026";
import type { StructuredGrid } from "./grid";
const derive = (grid: StructuredGrid, options?: { maxCells?: number }) =>
  deriveClinicalPreservationCandidates(createStructuredConfiguration(grid), options);
describe("D026 E2a positive clinical preservation evidence (advisory only)", () => {
  it("requires both an exact clinical schema alias and all compatible values", () => {
    const grid = {
      headers: [
        "PCR mg/L",
        "DLQI",
        "Peso_kg",
        "Talla_cm",
        "VARIABLE_T1_001",
        "NHC",
        "Edad",
        "Fecha_Visita",
        "Diagnostico",
      ],
      rows: [
        [3.4, 12, 70, 170, 1, "P001", 45, "2026-01-01", "Asma"],
        [0, 0, 68, 169, 2, "P002", 46, "2026-01-02", "Fractura"],
      ],
    };
    const c = createStructuredConfiguration(grid),
      before = JSON.stringify(c),
      r = deriveClinicalPreservationCandidates(c);
    expect(r.columns.filter((x) => x.eligible).map((x) => x.columnIndex)).toEqual([0, 1, 2, 3]);
    expect(r.coverage).toEqual({ scannedCells: 18, totalCells: 18, complete: true });
    expect(JSON.stringify(c)).toBe(before);
    expect(c.exportReady).toBe(false);
    expect(r.columns[4].eligible).toBe(false);
    expect(JSON.stringify(r)).not.toContain("P001");
    expect(JSON.stringify(r)).not.toContain("Fractura");
    expect(Object.isFrozen(r.columns)).toBe(true);
  });
  it("checks every row and rejects signal-like content, mixed types, out-of-range scales, ambiguous syntax and blanks", () => {
    const headers = [
      "PCR mg/L",
      "DLQI",
      "Peso_kg",
      "Talla_cm",
      "IMC",
      "DAS28",
      "IHS4",
      "Glucosa mg/dL",
      "Hemoglobina g/dL",
    ];
    const rows = Array.from(
      { length: 61 },
      () => [3, 12, 70, 170, 24, 3, 4, 99, null] as (string | number | null)[]
    );
    rows[60] = [
      "12345678A",
      31,
      "email@example.invalid",
      "170 cm",
      "024",
      "3e0",
      123456,
      "2026-01-01",
      null,
    ];
    const r = derive({ headers, rows });
    expect(r.columns.every((x) => !x.eligible)).toBe(true);
    expect(r.coverage.scannedCells).toBe(549);
  });
  it("supports homogeneous canonical decimal text from CSV without rewriting its values", () => {
    const r = derive({
      headers: ["PCR mg/L", "DLQI", "IMC", "DAS28"],
      rows: [
        ["3,4", "12", "24.5", "3.2"],
        ["0", "0", "22.1", "2.9"],
        [null, "4", "21.5", "3.4"],
      ],
    });
    expect(r.columns.filter((x) => x.eligible).map((x) => x.columnIndex)).toEqual([0, 1, 2, 3]);
  });
  it("does not accept arbitrary numeric IDs, duplicate or conflicting headers, prior decisions or group marks", () => {
    const g = {
      headers: [
        "PCR mg/L",
        "PCR_MG_L",
        "DLQI DNI",
        "Peso_kg",
        "Talla_cm",
        "IMC",
        "Edad",
        "ID_paciente",
        "NAD_mcf1",
        "Campo_Extra",
      ],
      rows: [[1, 1, 1, 70, 170, 24, 45, "P001", 1, 1]],
    };
    let c = createStructuredConfiguration(g);
    c = overrideColumnClass(c, 3, "insensitive");
    c = applyStructuredBulkClasses(c, [4], "sensitive");
    const r = deriveClinicalPreservationCandidates(c);
    expect(r.columns.filter((x) => x.eligible).map((x) => x.columnIndex)).toEqual([5]);
    expect(c.groupClassifiedIndices).toEqual([4]);
    expect(c.exportReady).toBe(false);
  });
  it("blocks all candidates on incomplete coverage, empty grids and hidden surplus cells", () => {
    const g = {
      headers: ["PCR mg/L", "DLQI"],
      rows: [
        [1, 2],
        [3, 4],
      ],
    };
    expect(derive(g, { maxCells: 3 }).coverage.complete).toBe(false);
    expect(derive(g, { maxCells: 3 }).columns.every((x) => !x.eligible)).toBe(true);
    expect(derive({ headers: g.headers, rows: [] }).columns.every((x) => !x.eligible)).toBe(true);
    expect(
      derive({ headers: g.headers, rows: [[1, 2, "unexpected"]] }).columns.every((x) => !x.eligible)
    ).toBe(true);
  });
  it("scans 497 columns but leaves unknown clinical meaning unresolved", () => {
    const headers = [
      "PCR mg/L",
      "DLQI",
      "IMC",
      ...Array.from({ length: 494 }, (_, i) => "VARIABLE_T1_" + i),
    ];
    const rows = Array.from({ length: 40 }, () =>
      headers.map((_, i) => (i === 0 ? 1.2 : i === 1 ? 10 : i === 2 ? 24 : 1))
    );
    const r = derive({ headers, rows });
    expect(r.coverage).toEqual({ scannedCells: 19880, totalCells: 19880, complete: true });
    expect(r.columns.filter((x) => x.eligible).map((x) => x.columnIndex)).toEqual([0, 1, 2]);
  });
});
