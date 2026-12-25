import { describe, expect, it } from "vitest";
import {
  createStructuredConfiguration,
  overrideColumnAction,
  overrideColumnClass,
  selectPatientIdColumn,
} from "./configuration";
import { applyExceptionTreatment, availableExceptionTreatments } from "./exception-treatment.d026";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";

const fixture = () =>
  createStructuredConfiguration({ headers: ["Edad"], rows: [[47], [89], [90], [null], ["54"]] });
const plan = (c: ReturnType<typeof fixture>, policyId: "standard" | "strict" = "standard") =>
  buildStructuredTransformPlan(c, { policyId, jobSeed: "age-d026-fictitious" });

describe("D026 B2.2b age treatment", () => {
  it("offers only age-specific bounded choices and no new exact KEEP route", () => {
    expect(availableExceptionTreatments(fixture(), 0)).toEqual([
      "age-band-5",
      "age-band-10",
      "age-band-15",
      "age-band-20",
      "remove",
    ]);
    expect(
      availableExceptionTreatments(
        createStructuredConfiguration({ headers: ["PCR"], rows: [[47]] }),
        0
      )
    ).toEqual(["remove"]);
  });
  it.each([
    ["age-band-5", ["45–49 años", "85–89 años", "90+ años", null, "50–54 años"]],
    ["age-band-10", ["40–49 años", "80–89 años", "90+ años", null, "50–59 años"]],
    ["age-band-15", ["45–59 años", "75–89 años", "90+ años", null, "45–59 años"]],
    ["age-band-20", ["40–59 años", "80–89 años", "90+ años", null, "40–59 años"]],
  ] as const)("materializes %s in the canonical Safe dataset", (action, expected) => {
    const base = fixture();
    const snapshot = JSON.stringify(base);
    const c = applyExceptionTreatment(base, 0, action);
    expect(c.columns[0].effectiveClass).toBe("quasi-identifier");
    expect(c.columns[0].effectiveAction).toBe(action);
    const prepared = prepareStructuredOutput(c, plan(c));
    expect(prepared.status).toBe("ready");
    if (prepared.status !== "ready") throw Error("Expected synthetic output");
    expect(prepared.output.safe.rows.map((r) => r[0])).toEqual(expected);
    expect(prepared.output.confidential.columns[0].disposition).toBe("age-band");
    expect(prepared.output.confidential.totals).toMatchObject({ dateAge: 0, ageBand: 1 });
    expect(prepared.output.confidential.columns[0].entries).toContainEqual({
      original: "47",
      transformed: expected[0],
    });
    expect(JSON.stringify(base)).toBe(snapshot);
  });
  it("supports removal and repeated decisions without stale ranges", () => {
    const c = applyExceptionTreatment(fixture(), 0, "age-band-10");
    const removed = applyExceptionTreatment(c, 0, "remove");
    expect(plan(removed).columns[0].disposition).toEqual({ kind: "remove" });
    const restored = applyExceptionTreatment(removed, 0, "age-band-20");
    expect(restored.columns[0].effectiveAction).toBe("age-band-20");
  });
  it("blocks invalid age values, narrower bands under strict policy, and unrelated columns", () => {
    const fractional = applyExceptionTreatment(
      createStructuredConfiguration({ headers: ["Edad"], rows: [[47.5]] }),
      0,
      "age-band-10"
    );
    expect(prepareStructuredOutput(fractional, plan(fractional)).status).toBe("blocked");
    const narrow = applyExceptionTreatment(fixture(), 0, "age-band-5");
    expect(prepareStructuredOutput(narrow, plan(narrow, "strict")).status).toBe("blocked");
    const nonAge = overrideColumnClass(
      createStructuredConfiguration({ headers: ["PCR"], rows: [[47]] }),
      0,
      "quasi-identifier"
    );
    expect(() => overrideColumnAction(nonAge, 0, "age-band-10")).toThrow();
    expect(() => applyExceptionTreatment(nonAge, 0, "age-band-10")).toThrow();
    const locked = selectPatientIdColumn(fixture(), "Edad");
    expect(() => applyExceptionTreatment(locked, 0, "age-band-10")).toThrow();
  });
  it("keeps unrelated unresolved columns blocked", () => {
    const c = applyExceptionTreatment(
      createStructuredConfiguration({ headers: ["Edad", "Campo_extra"], rows: [[47, 1]] }),
      0,
      "age-band-10"
    );
    expect(c.exportReady).toBe(false);
    expect(prepareStructuredOutput(c, plan(c)).status).toBe("blocked");
  });
});
