import { describe, it, expect } from "vitest";
import { createStructuredConfiguration, overrideColumnClass } from "./configuration";
import { buildStructuredTransformPlan } from "./transform-plan";
import { prepareStructuredOutput } from "./transformed-dataset";
import {
  confirmClinicalPreservationDecision,
  currentClinicalPreservationDecision,
  type ClinicalPreservationScope,
} from "./clinical-preservation-decision.d026";
const make = () => {
  const configuration = createStructuredConfiguration({
    headers: ["DLQI", "IMC", "Variable_X", "NHC"],
    rows: [
      [12, 24, 1, "SINT_1"],
      [0, 23, 0, "SINT_2"],
    ],
  });
  const plan = buildStructuredTransformPlan(configuration, {
    policyId: "standard",
    jobSeed: "synthetic",
  });
  return Object.freeze({
    jobId: "synthetic",
    configuration,
    plan,
    preparation: prepareStructuredOutput(configuration, plan),
  });
};
describe("D026 E2b confirmed clinical preservation intent", () => {
  it("records exact selected scope without changing Unknown, plan, group marks or readiness", () => {
    const scope = make();
    const before = JSON.stringify(scope);
    const decision = confirmClinicalPreservationDecision(scope, scope, [1, 0], []);
    expect(decision).toEqual({
      disposition: "preserve-clinical-confirmed-pending-check",
      columns: [
        { columnIndex: 0, schemaId: "dlqi" },
        { columnIndex: 1, schemaId: "bmi" },
      ],
    });
    expect(Object.isFrozen(decision)).toBe(true);
    expect(Object.isFrozen(decision?.columns)).toBe(true);
    expect(currentClinicalPreservationDecision(scope, decision)).toBe(decision);
    expect(JSON.stringify(scope)).toBe(before);
    expect(scope.configuration.exportReady).toBe(false);
    expect(scope.preparation.status).toBe("blocked");
    expect(JSON.stringify(decision)).not.toContain("SINT_1");
  });
  it("rejects empty, duplicate, invalid, arbitrary and manually excluded selections atomically", () => {
    const scope = make();
    for (const indices of [[], [0, 0], [0, 2], [0, 3], [-1], [1.2], [999]])
      expect(confirmClinicalPreservationDecision(scope, scope, indices, [])).toBeNull();
    expect(confirmClinicalPreservationDecision(scope, scope, [0, 1], [1])).toBeNull();
  });
  it("rejects old scope after policy, options, source, preparation or job changes and forged receipts", () => {
    const scope = make(),
      decision = confirmClinicalPreservationDecision(scope, scope, [0], [])!;
    const changedConfig = overrideColumnClass(scope.configuration, 0, "insensitive");
    const variants: ClinicalPreservationScope[] = [
      { ...scope },
      { ...scope, jobId: "different" },
      { ...scope, configuration: changedConfig },
      {
        ...scope,
        plan: buildStructuredTransformPlan(scope.configuration, {
          policyId: "strict",
          jobSeed: scope.jobId,
        }),
      },
      { ...scope, preparation: prepareStructuredOutput(scope.configuration, scope.plan) },
      { ...make() },
    ];
    for (const next of variants) {
      expect(currentClinicalPreservationDecision(next, decision)).toBeNull();
      expect(confirmClinicalPreservationDecision(next, scope, [0], [])).toBeNull();
    }
    expect(currentClinicalPreservationDecision(scope, { ...decision })).toBeNull();
    expect(currentClinicalPreservationDecision(null, decision)).toBeNull();
  });
});
