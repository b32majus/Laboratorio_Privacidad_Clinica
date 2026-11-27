import { describe, expect, it } from "vitest";
import {
  createStructuredConfiguration,
  overrideColumnClass,
  selectPatientIdColumn,
} from "./configuration";
import { applyExceptionTreatment, availableExceptionTreatments } from "./exception-treatment.d026";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";

const grid = {
  headers: [
    "NHC",
    "ID_Paciente",
    "Nombre_Paciente",
    "NAT_DNI",
    "Medico",
    "Centro",
    "Ciudad",
    "Edad",
    "Fecha_Visita",
    "Observaciones",
    "Campo_extra",
  ],
  rows: [
    [
      "P001",
      1234,
      "Persona A",
      1234,
      "Profesional A",
      "Centro A",
      "Ciudad A",
      47,
      "2026-01-01",
      "Nota ficticia",
      1,
    ],
    [
      "P001",
      1234,
      "Persona A",
      1234,
      "Profesional A",
      "Centro A",
      "Ciudad A",
      48,
      "2026-02-01",
      "Nota ficticia",
      2,
    ],
  ],
};
const config = () => createStructuredConfiguration(grid);
const plan = (c: ReturnType<typeof config>) =>
  buildStructuredTransformPlan(c, { policyId: "standard", jobSeed: "d026-synthetic" });

describe("D026 B2.2a: canonical productive treatments", () => {
  it("exposes only treatments currently executable, no unrestricted KEEP or unsupported choices", () => {
    const c = config();
    expect(availableExceptionTreatments(c, 3)).toEqual(["remove"]);
    expect(availableExceptionTreatments(c, 4)).toEqual(["pseudonymize", "remove"]);
    expect(availableExceptionTreatments(c, 5)).toEqual([
      "pseudonymize",
      "generalize-entity",
      "remove",
    ]);
    expect(availableExceptionTreatments(c, 6)).toEqual([
      "pseudonymize",
      "generalize-entity",
      "remove",
    ]);
    expect(availableExceptionTreatments(c, 8)).toEqual(["date-policy", "remove"]);
    expect(availableExceptionTreatments(c, 9)).toEqual(["process-as-text"]);
    expect(availableExceptionTreatments(c, 10)).toEqual([]);
    expect(availableExceptionTreatments(c, 7)).toEqual([
      "age-band-5",
      "age-band-10",
      "age-band-15",
      "age-band-20",
      "remove",
    ]);
  });
  it("removes direct identifiers and pseudonymizes entities through the canonical plan, immutably", () => {
    const c = config();
    const before = JSON.stringify(c);
    const next = applyExceptionTreatment(
      applyExceptionTreatment(c, 3, "remove"),
      4,
      "pseudonymize"
    );
    expect(next.columns[3].effectiveClass).toBe("identifier");
    expect(next.columns[4].effectiveClass).toBe("quasi-identifier");
    expect(plan(next).columns[3].disposition).toEqual({ kind: "remove" });
    expect(plan(next).columns[4].disposition).toEqual({ kind: "pseudonymize", prefix: "MED" });
    expect(JSON.stringify(c)).toBe(before);
    expect(next.exportReady).toBe(false);
    const removed = applyExceptionTreatment(next, 4, "remove");
    expect(removed.columns[4].effectiveClass).toBe("quasi-identifier");
    expect(plan(removed).columns[4].disposition).toEqual({ kind: "remove" });
  });
  it("uses the real output builder, not a preview-only label", () => {
    const base = createStructuredConfiguration({
      headers: ["NAT_DNI", "Medico", "Centro"],
      rows: [
        [1234, "Profesional A", "Centro A"],
        [5678, "Profesional A", "Centro B"],
      ],
    });
    const next = applyExceptionTreatment(
      applyExceptionTreatment(applyExceptionTreatment(base, 0, "remove"), 1, "pseudonymize"),
      2,
      "remove"
    );
    const result = prepareStructuredOutput(next, plan(next));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("expected synthetic output");
    expect(result.output.safe.headers).toEqual(["Medico"]);
    expect(result.output.safe.rows).toEqual([["MED_001"], ["MED_001"]]);
    expect(JSON.stringify(result.output.safe)).not.toMatch(/1234|5678|Profesional A|Centro A/);
  });
  it("routes dates and text to existing review operators, without allowing a raw date override", () => {
    const c = config();
    const next = applyExceptionTreatment(
      applyExceptionTreatment(c, 8, "date-policy"),
      9,
      "process-as-text"
    );
    expect(plan(next).columns[8].disposition).toEqual({ kind: "date-age", role: "visit-date" });
    expect(plan(next).columns[9].disposition).toEqual({ kind: "free-text" });
    expect(prepareStructuredOutput(next, plan(next)).status).toBe("blocked");
    expect(() => applyExceptionTreatment(c, 8, "keep" as never)).toThrow();
  });
  it("refuses contradictory locks, unsupported choices, no-signal and uncertain categories", () => {
    const c = selectPatientIdColumn(config(), "NHC");
    expect(availableExceptionTreatments(c, 0)).toEqual([]);
    expect(() => applyExceptionTreatment(c, 0, "remove")).toThrow();
    expect(() => applyExceptionTreatment(c, 3, "pseudonymize")).toThrow();
    expect(() => applyExceptionTreatment(c, 10, "remove")).toThrow();
    expect(() => applyExceptionTreatment(c, 99, "remove")).toThrow();
    const uncertain = createStructuredConfiguration({
      headers: ["Edad_variable_DNI"],
      rows: [[47]],
    });
    expect(availableExceptionTreatments(uncertain, 0)).toEqual([]);
    expect(() => applyExceptionTreatment(uncertain, 0, "remove")).toThrow();
    const reviewed = overrideColumnClass(c, 10, "insensitive");
    expect(availableExceptionTreatments(reviewed, 10)).toEqual([]);
  });
});

it("B2 · applies a complete compatible selection atomically and rejects incompatible or repeated columns", async () => {
  const { applyBulkExceptionTreatment } = await import("./exception-treatment.d026");
  const c = selectPatientIdColumn(config(), "NHC");
  const before = JSON.stringify(c);
  const next = applyBulkExceptionTreatment(c, [4, 5, 6], "pseudonymize");
  expect(next).toEqual(
    [4, 5, 6].reduce((s, i) => applyExceptionTreatment(s, i, "pseudonymize"), c)
  );
  expect(() => applyBulkExceptionTreatment(c, [4, 0], "pseudonymize")).toThrow();
  expect(() => applyBulkExceptionTreatment(c, [4, 4], "pseudonymize")).toThrow();
  expect(() => applyBulkExceptionTreatment(c, [], "remove")).toThrow();
  expect(JSON.stringify(c)).toBe(before);
});
