import { describe, it, expect } from "vitest";
import { createStructuredConfiguration, applyStructuredBulkClasses } from "./configuration";
import { buildStructuredTransformPlan } from "./transform-plan";
import { computeStructuredOutput, prepareStructuredOutput } from "./transformed-dataset";
import {
  confirmClinicalPreservationDecision,
  transferClinicalPreservationDecision,
  currentClinicalPreservationDecision,
  revokeClinicalPreservationDecision,
} from "./clinical-preservation-decision.d026";
import { createJob, withReviewState } from "../domain/job";
import {
  bindStructuredOutputAvailability,
  deriveOutputAuthorization,
  isConfidentialOutputAvailable,
} from "../privacy-gate/output-authorization.d026";
const make = (group = false) => {
  const job = createJob({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] });
  let configuration = createStructuredConfiguration({
    headers: ["DLQI", "IMC", "VARIABLE_X"],
    rows: [
      [10, 24, 1],
      [0, 25, 0],
    ],
  });
  if (group) configuration = applyStructuredBulkClasses(configuration, [2], "sensitive");
  const options = { jobSeed: job.id, policyId: job.policyId };
  const plan = buildStructuredTransformPlan(configuration, options);
  const preparation = prepareStructuredOutput(configuration, plan);
  const scope = Object.freeze({ jobId: job.id, configuration, plan, preparation });
  const decision = confirmClinicalPreservationDecision(scope, scope, [0], [])!;
  return { job, configuration, options, scope, decision };
};
describe("D026 E2c canonical pending preservation plan", () => {
  it("plans only selected members as their own disposition, never KEEP; unresolved and group guards remain", () => {
    for (const group of [false, true]) {
      const { configuration, options, scope, decision } = make(group);
      const plan = buildStructuredTransformPlan(configuration, {
        ...options,
        clinicalPreservation: { scope, decision },
      });
      expect(plan.columns[0]).toMatchObject({
        effectiveClass: "unknown",
        effectiveAction: "review-required",
        disposition: { kind: "preserve-clinical-pending", schemaId: "dlqi" },
      });
      expect(plan.columns[1].disposition.kind).toBe("unsupported");
      expect(plan.dispositionsReady).toBe(false);
      expect(plan.blockingColumns).toContain(0);
      const preparation = prepareStructuredOutput(configuration, plan);
      expect(preparation).toMatchObject({ status: "blocked", output: null });
      expect(preparation.reasons.join(" ")).toContain(
        "Conservación clínica confirmada de 1 variables"
      );
      if (group) expect(preparation.reasons.join(" ")).toContain("riesgo agregado");
      expect(configuration.groupClassifiedIndices).toEqual(group ? [2] : []);
      expect(() =>
        computeStructuredOutput(configuration, { ...plan, dispositionsReady: true })
      ).toThrow();
    }
  });
  it("rejects forged, stale, cross-policy and revoked receipts; transfer invalidates the prior scope", () => {
    const { configuration, options, scope, decision } = make();
    const build = (receipt = decision) =>
      buildStructuredTransformPlan(configuration, {
        ...options,
        clinicalPreservation: { scope, decision: receipt },
      });
    expect(() => build({ ...decision })).toThrow();
    expect(() =>
      buildStructuredTransformPlan(configuration, {
        ...options,
        policyId: "strict",
        clinicalPreservation: { scope, decision },
      })
    ).toThrow();
    const plan = build(),
      preparation = prepareStructuredOutput(configuration, plan),
      next = Object.freeze({ ...scope, plan, preparation });
    expect(transferClinicalPreservationDecision(scope, next, decision)).toBe(true);
    expect(currentClinicalPreservationDecision(scope, decision)).toBeNull();
    expect(currentClinicalPreservationDecision(next, decision)).toBe(decision);
    expect(() => build()).toThrow();
    revokeClinicalPreservationDecision(decision);
    expect(currentClinicalPreservationDecision(next, decision)).toBeNull();
    expect(() =>
      buildStructuredTransformPlan(configuration, {
        ...options,
        clinicalPreservation: { scope: next, decision },
      })
    ).toThrow();
  });
  it("rejects a ready flag for a pending plan even with a matching job and binding", () => {
    const { job, configuration, options, scope, decision } = make();
    const plan = buildStructuredTransformPlan(configuration, {
      ...options,
      clinicalPreservation: { scope, decision },
    });
    const clean = createStructuredConfiguration({ headers: ["Diagnostico"], rows: [["Asma"]] });
    const ready = prepareStructuredOutput(clean, buildStructuredTransformPlan(clean, options));
    expect(ready.status).toBe("ready");
    const candidate = { kind: "structured" as const, configuration, plan, preparation: ready };
    const base = withReviewState(job, { complete: true });
    const bound = { ...base, outputs: bindStructuredOutputAvailability(base, candidate) };
    expect(deriveOutputAuthorization(bound, candidate).authorized).toBe(false);
    expect(isConfidentialOutputAvailable(bound, candidate)).toBe(false);
  });
});
