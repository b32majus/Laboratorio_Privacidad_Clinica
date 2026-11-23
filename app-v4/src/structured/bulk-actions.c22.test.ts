import { describe, expect, it } from "vitest";
import {
  StructuredConfigurationError,
  applyStructuredBulkActions,
  createStructuredConfiguration,
  selectPatientIdColumn,
  setStructuredDateRole,
} from "./configuration";
import type { StructuredGrid } from "./grid";

/** D-025 C2.2: same V4 per-column authority, one all-or-nothing write. No PHI. */
const GRID: StructuredGrid = {
  headers: ["NHC", "Nombre", "DNI", "Direccion", "CP", "Diagnostico", "Comentario", "CAMPO_400"],
  rows: [
    [
      "PAC-A",
      "Ana Ficticia",
      "12345678Z",
      "Calle Demo",
      "28001",
      "Caso ficticio",
      "Nota A",
      "Prueba A",
    ],
    [
      "PAC-A",
      "Ana Ficticia",
      "12345678Z",
      "Calle Demo",
      "28001",
      "Caso ficticio",
      "Nota B",
      "Prueba B",
    ],
    ["PAC-B", "Luis Ficticio", "87654321X", "Calle Otra", "28010", "Ejemplo", "Nota C", "Prueba C"],
  ],
};

describe("C2.2 bulk actions through the canonical V4 configuration", () => {
  it("applies a productive action to multiple compatible columns in one immutable transition", () => {
    const initial = createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" });
    const next = applyStructuredBulkActions(initial, [4], "pseudonymize");
    expect(next).not.toBe(initial);
    expect(next.columns[4].effectiveClass).toBe("quasi-identifier");
    expect(next.columns[4].effectiveAction).toBe("pseudonymize");
    expect(next.columns[4].actionSource).toBe("explicit");
    expect(initial.columns[4].effectiveAction).toBe("review-required");
    expect(next.columns[0].effectiveAction).toBe("study-id");
    expect(next.exportReady).toBe(false); // unresolved columns remain blocked
  });
  it("never partially applies a batch containing an incompatible column", () => {
    const initial = createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" });
    expect(() => applyStructuredBulkActions(initial, [4, 0], "pseudonymize")).toThrow(
      StructuredConfigurationError
    );
    expect(initial.columns[4].effectiveAction).toBe("review-required");
    expect(initial.actionOverrides[4]).toBeUndefined();
  });
  it("rejects a blanket unknown-to-keep and duplicate indices", () => {
    const initial = createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" });
    expect(() => applyStructuredBulkActions(initial, [7], "keep")).toThrow();
    expect(() => applyStructuredBulkActions(initial, [4, 4], "pseudonymize")).toThrow();
    expect(() => applyStructuredBulkActions(initial, [], "pseudonymize")).toThrow();
  });
  it("does not override the patient-ID derived action or date-derived authority", () => {
    const initial = createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" });
    expect(() => applyStructuredBulkActions(initial, [0], "remove")).toThrow();
  });
  it("rejects a patient-ID column with a date role, regardless of assignment order", () => {
    const patient = createStructuredConfiguration(GRID, { selectedPatientIdColumn: "NHC" });
    expect(() => setStructuredDateRole(patient, 0, "visit")).toThrow(StructuredConfigurationError);
    const dated = setStructuredDateRole(createStructuredConfiguration(GRID), 0, "visit");
    expect(() => selectPatientIdColumn(dated, "NHC")).toThrow(StructuredConfigurationError);
    expect(dated.columns[0].dateRole).toBe("visit");
    expect(patient.columns[0].dateRole).toBe("none");
  });
});
