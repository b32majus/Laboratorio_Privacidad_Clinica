import { describe, expect, it } from "vitest";
import { createStructuredConfiguration } from "./configuration";
import { deriveExceptionInventory } from "./exception-inventory.d026";
import type { StructuredGrid } from "./grid";

function inventory(headers: string[], rows: StructuredGrid["rows"]) {
  const configuration = createStructuredConfiguration({ headers, rows });
  const before = JSON.stringify(configuration);
  const result = deriveExceptionInventory(configuration);
  expect(JSON.stringify(configuration)).toBe(before);
  return result.columns;
}

describe("D-026 B1 targeted correction: header tokens and numeric clinical values", () => {
  it("finds identifying categories after family prefixes, including short numeric identifiers", () => {
    const records = inventory(
      ["NAD_ID_PACIENTE", "NAT_DNI", "NAD_EDAD", "NAT_FECHA_VISITA", "NAD_mcf1"],
      [
        [1234, 42, 47, "2026-01-01", 1],
        [1235, 43, 48, "2026-02-01", 0],
      ]
    );
    expect(records.map((c) => c.category)).toEqual([
      "patient-id",
      "direct-contact",
      "age",
      "care-date",
      "no-signal",
    ]);
    expect(records.slice(0, 4).every((c) => c.requiresAttention)).toBe(true);
  });
  it("recognizes complete identity phrases and reversed ID aliases without misclassifying patient names", () => {
    const records = inventory(
      ["Número de historia clínica", "Paciente_ID", "Fecha_Nacimiento_Paciente", "Nombre_Paciente"],
      [[1234, 34, "1979-01-01", "Persona ficticia"]]
    );
    expect(records.map((c) => c.category)).toEqual([
      "patient-id",
      "patient-id",
      "birth-date",
      "patient-name",
    ]);
  });
  it("does not conceal a conflicting later identifying term after an unrelated token", () => {
    const [r] = inventory(["Edad_variable_DNI"], [[47]]);
    expect(r.category).toBe("uncertain");
    expect(r.proposal).toBe("review");
  });
  it("keeps clean numerical clinical columns out of the text-review queue, but flags mixed content", () => {
    const records = inventory(
      ["PCR", "Resultado_analitica", "Escala", "Diagnostico", "Tratamiento"],
      [
        [1.5, 2.1, 1, "Diagnóstico inventado", 1],
        [2.1, 3, 2, "Otro diagnóstico", "Nota ficticia"],
      ]
    );
    expect(records.map((c) => c.category)).toEqual([
      "no-signal",
      "no-signal",
      "no-signal",
      "clinical-text",
      "uncertain",
    ]);
    expect(
      records.slice(0, 3).every((c) => c.proposal === "preserve-proposed" && !c.requiresAttention)
    ).toBe(true);
  });
  it("does not match arbitrary substrings and keeps unlabelled dates unresolved", () => {
    const records = inventory(["microcentro", "NAD_mcf1", "Campo_fecha"], [[1, 2, "2026-01-01"]]);
    expect(records.map((c) => c.category)).toEqual(["no-signal", "no-signal", "uncertain"]);
  });
});
