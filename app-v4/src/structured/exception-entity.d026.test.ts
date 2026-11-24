import { describe, expect, it } from "vitest";
import {
  createStructuredConfiguration,
  overrideColumnAction,
  overrideColumnClass,
} from "./configuration";
import { applyExceptionTreatment } from "./exception-treatment.d026";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";

const fixture = () =>
  createStructuredConfiguration({
    headers: ["Medico", "Centro", "Ciudad", "Nombre_Paciente", "Prueba_PCR"],
    rows: [
      ["Profesional A", "Centro A", "Localidad A", "Persona A", 1],
      ["Profesional A", "Centro B", "Localidad A", "Persona B", 2],
      ["Profesional B", "Centro A", null, null, 3],
    ],
  });
const plan = (c: ReturnType<typeof fixture>) =>
  buildStructuredTransformPlan(c, { policyId: "standard", jobSeed: "entity-d026" });
describe("D026 explicit category-specific pseudonyms", () => {
  it("uses the approved prefixes and canonical confidential mapping", () => {
    let c = fixture();
    for (const index of [0, 1, 2]) c = applyExceptionTreatment(c, index, "pseudonymize");
    c = applyExceptionTreatment(c, 3, "remove");
    const result = prepareStructuredOutput(c, plan(c));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("Expected synthetic result");
    expect(result.output.safe.headers).toEqual(["Medico", "Centro", "Ciudad", "Prueba_PCR"]);
    expect(result.output.safe.rows).toEqual([
      ["MED_001", "CENTRO_001", "CIUDAD_001", 1],
      ["MED_001", "CENTRO_002", "CIUDAD_001", 2],
      ["MED_002", "CENTRO_001", null, 3],
    ]);
    expect(result.output.confidential.columns[0].entries).toContainEqual({
      original: "Profesional A",
      transformed: "MED_001",
    });
    expect(JSON.stringify(result.output.safe)).not.toMatch(
      /Profesional A|Localidad A|Persona A|Centro A/
    );
  });
  it("does not collide or change codes across columns of the same entity category", () => {
    let c = createStructuredConfiguration({
      headers: ["Medico", "Doctor", "Centro"],
      rows: [
        ["Profesional A", "Profesional B", "Centro A"],
        ["Profesional B", "Profesional A", "Centro A"],
      ],
    });
    for (const index of [0, 1, 2]) c = applyExceptionTreatment(c, index, "pseudonymize");
    c = overrideColumnClass(c, 1, "quasi-identifier");
    expect(c.columns[1].effectiveAction).toBe("pseudonymize-entity");
    expect(c.columns[1].allowedActions).toContain("pseudonymize-entity");
    expect(overrideColumnClass(c, 1, "identifier").columns[1].effectiveAction).toBe("remove");
    const result = prepareStructuredOutput(c, plan(c));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("Expected synthetic result");
    expect(result.output.safe.rows).toEqual([
      ["MED_001", "MED_002", "CENTRO_001"],
      ["MED_002", "MED_001", "CENTRO_001"],
    ]);
    expect(result.output.confidential.columns[1].entries).toContainEqual({
      original: "Profesional B",
      transformed: "MED_002",
    });
  });
  it("does not change the legacy generic QID path", () => {
    const c = createStructuredConfiguration({ headers: ["Centro"], rows: [["Centro A"]] });
    const result = prepareStructuredOutput(c, plan(c));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("Expected synthetic result");
    expect(result.output.safe.rows).toEqual([["QID_001"]]);
  });
  it("retains class and supports removing then reapplying a category treatment", () => {
    const c = applyExceptionTreatment(fixture(), 0, "pseudonymize");
    const removed = applyExceptionTreatment(c, 0, "remove");
    expect(removed.columns[0].effectiveClass).toBe("quasi-identifier");
    expect(plan(removed).columns[0].disposition).toEqual({ kind: "remove" });
    const restored = applyExceptionTreatment(removed, 0, "pseudonymize");
    expect(plan(restored).columns[0].disposition).toMatchObject({
      kind: "pseudonymize",
      prefix: "MED",
    });
  });
  it("rejects category actions for non-entity fields", () => {
    const c = overrideColumnClass(fixture(), 4, "quasi-identifier");
    expect(() => overrideColumnAction(c, 4, "pseudonymize-entity")).toThrow();
    expect(() => applyExceptionTreatment(c, 3, "pseudonymize")).toThrow();
  });
});
