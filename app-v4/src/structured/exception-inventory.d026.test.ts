import { describe, expect, it } from "vitest";
import { createStructuredConfiguration } from "./configuration";
import { deriveExceptionInventory } from "./exception-inventory.d026";
import type { StructuredGrid } from "./grid";

const columns = [
  "NHC",
  "ID_Paciente",
  "Nombre_Paciente",
  "DNI",
  "Tarjeta_Sanitaria",
  "Direccion",
  "Telefono",
  "Correo",
  "Medico",
  "Centro",
  "Ciudad",
  "Edad",
  "Fecha_Nacimiento",
  "Fecha_Visita",
  "Observaciones",
  "Diagnostico",
  "NAD_mcf1",
  "Campo_extra",
];
const grid: StructuredGrid = {
  headers: columns,
  rows: [
    [
      "000123",
      "P001",
      "Persona ficticia",
      "12345678Z",
      "T001",
      "Calle ficticia",
      "612345678",
      "demo@example.invalid",
      "Profesional ficticio",
      "Centro ficticio",
      "Ciudad ficticia",
      47,
      "1979-01-01",
      "2026-01-01",
      "Contacto ficticio",
      "Diagnóstico inventado",
      1,
      2,
    ],
  ],
};
const derive = (g: StructuredGrid, options?: { maxCells?: number }) =>
  deriveExceptionInventory(createStructuredConfiguration(g), options);
describe("D-026 B1: advisory inventory; never grants a V4 action", () => {
  it("separates identity, clinical context, age, date and direct contact with functional proposals", () => {
    const r = derive(grid);
    expect(r.columns.map((c) => c.category)).toEqual([
      "patient-id",
      "patient-id",
      "patient-name",
      "direct-contact",
      "direct-contact",
      "direct-contact",
      "direct-contact",
      "direct-contact",
      "professional",
      "center",
      "locality",
      "age",
      "birth-date",
      "care-date",
      "free-text",
      "clinical-text",
      "no-signal",
      "no-signal",
    ]);
    expect(r.columns.slice(0, 14).map((c) => c.proposal)).toEqual([
      "pseudonymize",
      "pseudonymize",
      "remove",
      "remove",
      "remove",
      "remove",
      "remove",
      "remove",
      "pseudonymize",
      "pseudonymize",
      "pseudonymize",
      "preserve-proposed",
      "review",
      "preserve-proposed",
    ]);
    expect(r.columns[14].proposal).toBe("review");
    expect(r.columns[15].proposal).toBe("preserve-proposed");
    expect(r.columns[16].proposal).toBe("preserve-proposed");
    expect(r.columns[16].requiresAttention).toBe(false);
    expect(r.columns[11].requiresAttention).toBe(true);
    expect(r.coverage).toEqual({ scannedCells: 18, totalCells: 18, complete: true });
  });
  it("checks every row independently of V4 sampling and never hides an unexpected value behind a clinical heading", () => {
    const g: StructuredGrid = {
      headers: ["PCR", "NAD_mcf1", "Diagnostico", "Extra"],
      rows: Array.from({ length: 41 }, (_, i) => [
        i === 19 ? "12345678Z" : 1,
        0,
        i === 17 ? "Ficticio con contacto dentro" : null,
        i === 13 ? "demo@example.invalid" : 2,
      ]),
    };
    const r = derive(g);
    expect(r.columns[0].category).toBe("uncertain");
    expect(r.columns[0].proposal).toBe("review");
    expect(r.columns[0].requiresAttention).toBe(true);
    expect(r.columns[1].category).toBe("no-signal");
    expect(r.columns[2].category).toBe("clinical-text");
    expect(r.columns[3].category).toBe("uncertain");
    expect(r.coverage.scannedCells).toBe(164);
    expect(JSON.stringify(r)).not.toContain("demo@example.invalid");
    expect(JSON.stringify(r)).not.toContain("12345678Z");
    expect(JSON.stringify(r)).not.toContain("Ficticio con contacto dentro");
  });
  it("retains uncertainty for duplicate/blank headers, mixed values, unlabelled dates and numeric identifier-like values", () => {
    const g: StructuredGrid = {
      headers: ["Edad", " edad ", "", "Campo", "Extra_fecha", "Registro", "NAD_mcf1"],
      rows: [
        [47, 47, 0, 1, "2026-01-01", 123456, 0],
        [48, 48, 0, "texto inventado", "2026-02-01", 123457, 1],
      ],
    };
    const r = derive(g);
    expect(r.columns.slice(0, 6).every((c) => c.requiresAttention)).toBe(true);
    expect(r.columns.slice(0, 3).map((c) => c.category)).toEqual([
      "uncertain",
      "uncertain",
      "uncertain",
    ]);
    expect(r.columns[4].category).toBe("uncertain");
    expect(r.columns[5].category).toBe("uncertain");
    expect(r.columns[6].category).toBe("no-signal");
  });
  it("reports incomplete coverage and never proposes preservation for an unscanned field", () => {
    const g: StructuredGrid = {
      headers: ["X", "Y", "Z"],
      rows: [
        [1, 2, 3],
        [2, 3, 4],
        [3, 4, 5],
      ],
    };
    const r = derive(g, { maxCells: 2 });
    expect(r.coverage).toEqual({ scannedCells: 2, totalCells: 9, complete: false });
    expect(r.columns.every((c) => c.requiresAttention)).toBe(true);
    expect(r.columns.every((c) => c.proposal === "review")).toBe(true);
  });
  it("works on 497 columns with no mutation or export authority; no-signal does not resolve unknown", () => {
    const headers = ["NHC", "Edad", ...Array.from({ length: 495 }, (_, i) => "VAR_" + i)];
    const g: StructuredGrid = {
      headers,
      rows: Array.from({ length: 40 }, (_, i) =>
        headers.map((_, j) => (j === 0 ? "P" + (i % 10) : j === 1 ? 47 : j % 2))
      ),
    };
    const config = createStructuredConfiguration(g);
    const before = JSON.stringify(config);
    const r = deriveExceptionInventory(config);
    expect(r.columns).toHaveLength(497);
    expect(r.columns.filter((c) => c.requiresAttention)).toHaveLength(2);
    expect(r.coverage).toEqual({ scannedCells: 19880, totalCells: 19880, complete: true });
    expect(JSON.stringify(config)).toBe(before);
    expect(config.exportReady).toBe(false);
    expect(config.columns[2].effectiveAction).toBe("review-required");
    expect(Object.isFrozen(r)).toBe(true);
    expect(Object.isFrozen(r.columns)).toBe(true);
  });
});

it("B2 · distinguishes clinical service, physical location, clinical text and discharge dates", () => {
  const r = derive({
    headers: [
      "Servicio",
      "Planta",
      "Cama",
      "Codigo_Postal",
      "Diagnostico",
      "Tratamiento",
      "Medicacion",
      "Motivo_Consulta",
      "Motivo_Ingreso",
      "Alergias",
      "Dosis",
      "Fecha_Alta",
      "Notas",
    ],
    rows: [
      [
        "Reumatología",
        2,
        17,
        "41001",
        "Asma",
        "Tratamiento habitual",
        "Budesonida",
        "Disnea",
        "Exacerbación",
        "Penicilina",
        "200 mg",
        "2024-01-02",
        "Control",
      ],
    ],
  });
  expect(r.columns.map((c) => c.category)).toEqual([
    "clinical-service",
    "disposable-location",
    "disposable-location",
    "disposable-location",
    ...Array(7).fill("clinical-text"),
    "care-date",
    "free-text",
  ]);
  expect(r.columns.slice(1, 4).every((c) => c.proposal === "remove")).toBe(true);
  const injected = derive({ headers: ["Diagnostico"], rows: [["Asma"], ["12345678A"]] });
  expect(injected.columns[0].reasons).toContain("content-signal-in-clinical-column");
});
