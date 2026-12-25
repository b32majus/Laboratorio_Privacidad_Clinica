import { describe, expect, it } from "vitest";
import {
  createStructuredConfiguration,
  overrideColumnAction,
  overrideColumnClass,
  setStructuredDateRole,
  selectPatientIdColumn,
} from "./configuration";
import { applyExceptionTreatment, availableExceptionTreatments } from "./exception-treatment.d026";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";
const fixture = () =>
  createStructuredConfiguration({
    headers: ["Centro", "Ciudad", "Medico", "Prueba_PCR"],
    rows: [
      ["Centro ficticio A", "Localidad ficticia A", "Profesional A", 1],
      ["Centro ficticio B", "Localidad ficticia B", "Profesional A", 2],
      [null, null, "Profesional B", 3],
    ],
  });
const plan = (c: ReturnType<typeof fixture>) =>
  buildStructuredTransformPlan(c, { policyId: "standard", jobSeed: "synthetic-generalization" });
describe("D026 bounded entity generalization", () => {
  it("uses established coarse location labels, not inferred geographic or clinical details", () => {
    let c = fixture();
    expect(availableExceptionTreatments(c, 0)).toEqual([
      "pseudonymize",
      "generalize-entity",
      "remove",
    ]);
    expect(availableExceptionTreatments(c, 1)).toEqual([
      "pseudonymize",
      "generalize-entity",
      "remove",
    ]);
    expect(availableExceptionTreatments(c, 2)).toEqual(["pseudonymize", "remove"]);
    c = applyExceptionTreatment(
      applyExceptionTreatment(
        applyExceptionTreatment(c, 0, "generalize-entity"),
        1,
        "generalize-entity"
      ),
      2,
      "pseudonymize"
    );
    const result = prepareStructuredOutput(c, plan(c));
    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw Error("Synthetic fixture blocked");
    expect(result.output.safe.rows).toEqual([
      ["Centro Sanitario", "Zona Geografica", "MED_001", 1],
      ["Centro Sanitario", "Zona Geografica", "MED_001", 2],
      [null, null, "MED_002", 3],
    ]);
    expect(result.output.confidential.columns[0]).toMatchObject({
      disposition: "generalize-entity",
      entries: [
        { original: "Centro ficticio A", transformed: "Centro Sanitario" },
        { original: "Centro ficticio B", transformed: "Centro Sanitario" },
      ],
    });
    expect(result.output.confidential.totals.generalizeEntity).toBe(2);
    expect(result.output.confidential.totals.pseudonymize).toBe(1);
  });
  it("switches between real generalization, category pseudonym and deletion without stale choices", () => {
    const c = applyExceptionTreatment(fixture(), 0, "generalize-entity");
    expect(c.columns[0].effectiveAction).toBe("generalize-entity");
    expect(overrideColumnClass(c, 0, "quasi-identifier").columns[0].effectiveAction).toBe(
      "generalize-entity"
    );
    expect(plan(applyExceptionTreatment(c, 0, "pseudonymize")).columns[0].disposition).toEqual({
      kind: "pseudonymize",
      prefix: "CENTRO",
    });
    expect(plan(applyExceptionTreatment(c, 0, "remove")).columns[0].disposition).toEqual({
      kind: "remove",
    });
    expect(overrideColumnClass(c, 0, "identifier").columns[0].effectiveAction).toBe("remove");
  });
  it("rejects unrelated fields, locked identities, date roles and direct invalid configuration", () => {
    const base = fixture();
    expect(() => applyExceptionTreatment(base, 2, "generalize-entity")).toThrow();
    expect(() =>
      overrideColumnAction(overrideColumnClass(base, 3, "quasi-identifier"), 3, "generalize-entity")
    ).toThrow();
    expect(() =>
      applyExceptionTreatment(selectPatientIdColumn(base, "Centro"), 0, "generalize-entity")
    ).toThrow();
    expect(() =>
      applyExceptionTreatment(setStructuredDateRole(base, 0, "visit"), 0, "generalize-entity")
    ).toThrow();
    expect(() =>
      createStructuredConfiguration(base.grid, {
        overrides: { 3: "quasi-identifier" },
        actionOverrides: { 3: "generalize-entity" },
      })
    ).toThrow();
  });
  it("does not resolve unrelated unknown columns by implication", () => {
    const base = createStructuredConfiguration({
      headers: ["Centro", "Campo_Desconocido"],
      rows: [["Centro ficticio A", 123]],
    });
    const c = applyExceptionTreatment(base, 0, "generalize-entity");
    expect(prepareStructuredOutput(c, plan(c)).status).toBe("blocked");
  });
});
