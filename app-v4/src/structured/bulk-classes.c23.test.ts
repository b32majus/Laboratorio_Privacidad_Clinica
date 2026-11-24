import { describe, expect, it } from "vitest";
import {
  applyStructuredBulkClasses,
  createStructuredConfiguration,
  overrideColumnClass,
  overrideColumnAction,
  selectPatientIdColumn,
  setStructuredDateRole,
  undoStructuredBulkClasses,
  type StructuredBulkClassUndoEntry,
  StructuredConfigurationError,
} from "./configuration";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";
import type { StructuredGrid } from "./grid";

/** D-025 C2.3 RED contract: synthetic values only, no clinical input or network. */
const GRID: StructuredGrid = {
  headers: [
    "NHC",
    "NAD_mcf1_derecha",
    "NAD_mcf2_izquierda",
    "NAD_FECHA_VISITA",
    "NAD_ID_PACIENTE",
    "NAT_mcf3_derecha",
    "NAT_NOTA_LIBRE",
    "CAMPO_EXTRA",
  ],
  rows: [
    ["A0001", 1, 0, "2026-01-04", "A0001", 1, "Nota de prueba", "dato ficticio"],
    ["A0001", 0, 1, "2026-02-03", "A0001", 0, "Segunda nota", "otro dato"],
    ["B0002", 1, 1, "2026-01-11", "B0002", 1, "Sin incidencias", "más datos"],
  ],
};
const config = () => createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" });

const snapshot = (
  before: ReturnType<typeof config>,
  indices: readonly number[],
  nextClass: "sensitive" | "insensitive" | "quasi-identifier"
): readonly StructuredBulkClassUndoEntry[] =>
  indices.map((columnIndex) => ({
    columnIndex,
    previousOverride: before.overrides[columnIndex] ?? null,
    previouslyGrouped: before.groupClassifiedIndices.includes(columnIndex),
    appliedClass: nextClass,
  }));

describe("C2.3 group classes: explicit, atomic, fail-closed V4", () => {
  it("applies only the selected numeric members in one immutable transition, never auto-accepts the remainder", () => {
    const initial = config();
    const next = applyStructuredBulkClasses(initial, [1, 2], "sensitive");
    expect(next).not.toBe(initial);
    expect(initial.columns[1].effectiveClass).toBe("unknown");
    expect(next.columns[1].effectiveClass).toBe("sensitive");
    expect(next.columns[2].effectiveClass).toBe("sensitive");
    expect(next.columns[1].effectiveAction).toBe("keep");
    expect(next.columns[7].effectiveClass).toBe("unknown");
    expect(next.columns[7].requiresReview).toBe(true);
    expect(next.columns[0].effectiveAction).toBe("study-id");
    expect(next.groupClassifiedIndices).toEqual([1, 2]);
    expect(next.exportReady).toBe(false);
    expect(Object.isFrozen(next)).toBe(true);
    expect(Object.isFrozen(next.groupClassifiedIndices)).toBe(true);
  });

  it("rejects an entire mixed group containing a hidden identifier, a date, free text, a locked column or duplicates", () => {
    const initial = config();
    for (const group of [[1, 4], [1, 3], [1, 6], [1, 0], [1, 1], [], [1, 99], [-1], [1.5]]) {
      expect(() => applyStructuredBulkClasses(initial, group, "sensitive")).toThrow(
        StructuredConfigurationError
      );
    }
    expect(initial.overrides).toEqual({});
    expect(initial.groupClassifiedIndices).toEqual([]);
    expect(initial.columns[1].requiresReview).toBe(true);
    const withVisit = setStructuredDateRole(initial, 1, "visit");
    expect(() => applyStructuredBulkClasses(withVisit, [1, 2], "sensitive")).toThrow();
    expect(withVisit.columns[2].effectiveClass).toBe("unknown");
  });

  it("refuses unknown/non-group class choices and refuses to override a manually reviewed classification", () => {
    const initial = config();
    expect(() => applyStructuredBulkClasses(initial, [1], "unknown")).toThrow();
    expect(() => applyStructuredBulkClasses(initial, [1], "identifier")).toThrow();
    const manual = overrideColumnClass(initial, 1, "insensitive");
    expect(() => applyStructuredBulkClasses(manual, [1, 2], "sensitive")).toThrow();
    expect(manual.overrides[2]).toBeUndefined();
  });

  it("undoes exactly one prior group with one canonical rebuild and preserves a distinct group's classification", () => {
    const initial = config();
    const a = applyStructuredBulkClasses(initial, [1, 2], "sensitive");
    const b = applyStructuredBulkClasses(a, [5], "quasi-identifier");
    expect(b.groupClassifiedIndices).toEqual([1, 2, 5]);
    const next = undoStructuredBulkClasses(b, snapshot(a, [5], "quasi-identifier"));
    expect(next.columns[1].effectiveClass).toBe("sensitive");
    expect(next.columns[2].effectiveClass).toBe("sensitive");
    expect(next.columns[5].effectiveClass).toBe("unknown");
    expect(next.groupClassifiedIndices).toEqual([1, 2]);
    expect(next.exportReady).toBe(false);
    const reverted = undoStructuredBulkClasses(next, snapshot(initial, [1, 2], "sensitive"));
    expect(reverted.groupClassifiedIndices).toEqual([]);
    expect(reverted.overrides[1]).toBeUndefined();
    expect(reverted.overrides[2]).toBeUndefined();
    expect(reverted.columnsRequiringReview).toContain(1);
    expect(initial.groupClassifiedIndices).toEqual([]);
  });

  it("rejects manual class changes of a group-approved column until its group is undone", () => {
    const initial = config();
    const grouped = applyStructuredBulkClasses(initial, [1, 2], "sensitive");
    expect(() => overrideColumnClass(grouped, 1, "sensitive")).toThrow(
      StructuredConfigurationError
    );
    expect(() => overrideColumnClass(grouped, 1, "quasi-identifier")).toThrow(
      StructuredConfigurationError
    );
    expect(() => overrideColumnAction(grouped, 1, "remove")).toThrow(StructuredConfigurationError);
    expect(() => setStructuredDateRole(grouped, 1, "visit")).toThrow(StructuredConfigurationError);
    expect(grouped.columns[1].effectiveClass).toBe("sensitive");
    expect(grouped.columns[2].effectiveClass).toBe("sensitive");
    expect(grouped.groupClassifiedIndices).toEqual([1, 2]);
    const undone = undoStructuredBulkClasses(grouped, snapshot(initial, [1, 2], "sensitive"));
    expect(overrideColumnClass(undone, 1, "quasi-identifier").columns[1].effectiveClass).toBe(
      "quasi-identifier"
    );
  });

  it("does not unlock a Safe/Confidential output on group approval, even if there are no other pending columns", () => {
    const grid: StructuredGrid = {
      headers: ["NHC", "NAD_01", "NAD_02"],
      rows: [
        ["A0001", 1, 0],
        ["B0002", 0, 1],
      ],
    };
    const initial = createStructuredConfiguration(grid, { selectedPatientIdColumn: "NHC" });
    const grouped = applyStructuredBulkClasses(initial, [1, 2], "sensitive");
    expect(grouped.columnsRequiringReview).toEqual([]);
    expect(grouped.groupClassifiedIndices).toEqual([1, 2]);
    expect(grouped.exportReady).toBe(false);
    const plan = buildStructuredTransformPlan(grouped, {
      policyId: "standard",
      jobSeed: "c23-synthetic-job",
    });
    const preparation = prepareStructuredOutput(grouped, plan);
    expect(preparation.status).toBe("blocked");
    expect(preparation.output).toBeNull();
    expect(preparation.reasons.join(" ")).toMatch(/grupo|agrupad|riesgo|combinac/i);
    // Normal explicit V4 single-column decisions in older workflows stay unchanged.
    const individual = overrideColumnClass(
      overrideColumnClass(initial, 1, "sensitive"),
      2,
      "sensitive"
    );
    expect(individual.groupClassifiedIndices).toEqual([]);
    expect(individual.exportReady).toBe(true);
  });

  it("keeps the risk block across later single-column, patient, date and action transitions", () => {
    const initial = config();
    const grouped = applyStructuredBulkClasses(initial, [1], "sensitive");
    expect(overrideColumnClass(grouped, 7, "sensitive").groupClassifiedIndices).toEqual([1]);
    expect(selectPatientIdColumn(grouped, null).groupClassifiedIndices).toEqual([1]);
    expect(setStructuredDateRole(grouped, 3, "visit").groupClassifiedIndices).toEqual([1]);
  });

  it("refuses forged undo payloads that could erase the risk mark without undoing the classification", () => {
    const grid: StructuredGrid = {
      headers: ["NHC", "NAD_01", "NAD_02"],
      rows: [
        ["A0001", 1, 0],
        ["B0002", 0, 1],
      ],
    };
    const initial = createStructuredConfiguration(grid, { selectedPatientIdColumn: "NHC" });
    const grouped = applyStructuredBulkClasses(initial, [1, 2], "sensitive");
    const legitimate = snapshot(initial, [1, 2], "sensitive");
    const forged = legitimate.map((entry) => ({
      ...entry,
      previousOverride: "sensitive" as const,
      previouslyGrouped: false,
    }));
    expect(() => undoStructuredBulkClasses(grouped, forged)).toThrow(StructuredConfigurationError);
    expect(grouped.groupClassifiedIndices).toEqual([1, 2]);
    expect(grouped.exportReady).toBe(false);
    const individual = overrideColumnClass(initial, 1, "sensitive");
    expect(() =>
      undoStructuredBulkClasses(individual, snapshot(initial, [1], "sensitive"))
    ).toThrow(StructuredConfigurationError);
    expect(individual.overrides[1]).toBe("sensitive");
  });
});
