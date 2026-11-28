import { describe, expect, it } from "vitest";
import {
  createStructuredConfiguration,
  selectPatientIdColumn,
  overrideColumnAction,
  setStructuredDateRole,
} from "./configuration";
import { applyExceptionTreatment, availableExceptionTreatments } from "./exception-treatment.d026";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";
const fixture = () =>
  createStructuredConfiguration({
    headers: ["Fecha_Visita", "Fecha_Nacimiento", "Prueba_PCR"],
    rows: [
      ["2026-01-12", "1980-03-14", 1],
      ["2026-02-12", "1980-03-14", 2],
    ],
  });
const plan = (c: ReturnType<typeof fixture>) =>
  buildStructuredTransformPlan(c, { policyId: "standard", jobSeed: "date-d026" });
describe("D026 date treatment choices", () => {
  it("removes both date columns from real output and never emits original values", () => {
    const original = fixture();
    const c = applyExceptionTreatment(applyExceptionTreatment(original, 0, "remove"), 1, "remove");
    const result = prepareStructuredOutput(c, plan(c));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("Expected synthetic result");
    expect(result.output.safe.headers).toEqual(["Prueba_PCR"]);
    expect(result.output.safe.rows).toEqual([[1], [2]]);
    expect(result.output.confidential.columns[0].entries).toContainEqual({
      original: "2026-01-12",
      transformed: null,
    });
    expect(original.dateRoles).toEqual({});
  });
  it("switches between derived date policy and removal without unlocking patient identity", () => {
    const c = applyExceptionTreatment(fixture(), 0, "date-policy");
    expect(availableExceptionTreatments(c, 0)).toEqual(["date-policy", "care-year", "remove"]);
    expect(() => overrideColumnAction(c, 0, "remove")).toThrow();
    const removed = applyExceptionTreatment(c, 0, "remove");
    expect(removed.columns[0].dateRole).toBe("none");
    expect(plan(removed).columns[0].disposition).toEqual({ kind: "remove" });
    const restored = applyExceptionTreatment(removed, 0, "date-policy");
    expect(plan(restored).columns[0].disposition).toEqual({ kind: "date-age", role: "visit-date" });
    const patient = selectPatientIdColumn(fixture(), "Fecha_Visita");
    expect(availableExceptionTreatments(patient, 0)).toEqual([]);
    expect(() => applyExceptionTreatment(patient, 0, "remove")).toThrow();
  });
  it("does not silently replace a manually assigned temporal role", () => {
    const c = setStructuredDateRole(fixture(), 0, "birth");
    expect(availableExceptionTreatments(c, 0)).toEqual(["date-policy", "remove"]);
    expect(applyExceptionTreatment(c, 0, "date-policy")).toBe(c);
    expect(applyExceptionTreatment(c, 0, "remove").columns[0].dateRole).toBe("none");
  });
  it("offers removal even when another column has the unique visit role", () => {
    const c = createStructuredConfiguration({
      headers: ["Fecha_Visita", "Fecha_Consulta"],
      rows: [["2026-01-12", "2026-01-13"]],
    });
    const configured = applyExceptionTreatment(c, 0, "date-policy");
    expect(availableExceptionTreatments(configured, 1)).toEqual([
      "date-policy",
      "care-year",
      "remove",
    ]);
    const next = applyExceptionTreatment(configured, 1, "remove");
    expect(next.columns[0].dateRole).toBe("visit");
    expect(plan(next).columns[1].disposition).toEqual({ kind: "remove" });
  });
});
