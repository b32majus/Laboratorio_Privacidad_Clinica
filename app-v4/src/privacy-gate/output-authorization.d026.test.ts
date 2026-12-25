import { describe, expect, it } from "vitest";
import {
  createJob,
  beginProcessing,
  completeProcessing,
  withReviewState,
  setPolicy,
  type Job,
} from "../domain/job";
import { createReviewSession, applyDecision } from "../review/review-domain";
import { createStructuredConfiguration } from "../structured/configuration";
import { buildStructuredTransformPlan } from "../structured/transform-plan";
import { prepareStructuredOutput } from "../structured/transformed-dataset";
import {
  bindSingleOutputAvailability,
  bindStructuredOutputAvailability,
  deriveOutputAuthorization,
} from "./output-authorization.d026";
const text = "Nombre ficticio: Persona Alfa. Control estable.";
const make = () => {
  const job = completeProcessing(beginProcessing(createJob({ type: "pasted-text", text })));
  const pending = createReviewSession({
    originalText: text,
    detections: [{ type: "NOMBRE", subtype: "paciente", start: 17, end: 29, proposed: "PAC_001" }],
  });
  const review = applyDecision(pending, pending.detections[0].id, "accepted");
  return { job, pending, review };
};
const install = (job: Job, outputs: Job["outputs"], complete: boolean): Job =>
  Object.freeze({ ...withReviewState(job, { complete }), outputs });
describe("D026 E1a shared output authorization", () => {
  it("separates completion from a bound permission; no unbound ready flag can authorize", () => {
    const { job, review } = make();
    const candidate = { kind: "text" as const, review };
    const unbound = install(job, { safeOutputReady: true, confidentialAuditReady: true }, true);
    expect(deriveOutputAuthorization(unbound, candidate)).toMatchObject({
      reviewComplete: true,
      authorized: false,
      blockers: ["unbound-output"],
    });
    const bound = install(job, bindSingleOutputAvailability(job, review), true);
    expect(deriveOutputAuthorization(bound, candidate)).toMatchObject({
      reviewComplete: true,
      authorized: true,
      blockers: [],
    });
    expect(Object.keys(bound.outputs).sort()).toEqual([
      "confidentialAuditReady",
      "safeOutputReady",
    ]);
    expect(JSON.stringify(bound.outputs)).not.toContain("Persona Alfa");
  });
  it("denies stale decisions even with identical text and ready counts, and denies cross-job and cross-policy binding", () => {
    const { job, review, pending } = make();
    const bound = install(job, bindSingleOutputAvailability(job, review), true);
    const changed = applyDecision(review, pending.detections[0].id, "modified", {
      replacement: "PAC_002",
    });
    expect(deriveOutputAuthorization(bound, { kind: "text", review: changed }).authorized).toBe(
      false
    );
    const other = make().job;
    expect(
      deriveOutputAuthorization(install(other, bound.outputs, true), { kind: "text", review })
        .authorized
    ).toBe(false);
    expect(
      deriveOutputAuthorization(install(setPolicy(job, "strict"), bound.outputs, true), {
        kind: "text",
        review,
      }).authorized
    ).toBe(false);
    expect(
      deriveOutputAuthorization({ ...bound, processing: "failed" }, { kind: "text", review })
        .authorized
    ).toBe(false);
    expect(
      deriveOutputAuthorization({ ...bound, review: { complete: false } }, { kind: "text", review })
        .authorized
    ).toBe(false);
    expect(deriveOutputAuthorization(bound, { kind: "text", review: pending }).reviewComplete).toBe(
      false
    );
  });
  it("binds an exact structured configuration, plan and preparation; stale references never authorize", () => {
    const job = createJob({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] });
    const configuration = createStructuredConfiguration(
      {
        headers: ["NHC", "Diagnóstico"],
        rows: [
          ["P-001", "Fractura"],
          ["P-002", "Asma"],
        ],
      },
      { selectedPatientIdColumn: "NHC" }
    );
    const plan = buildStructuredTransformPlan(configuration, {
      policyId: job.policyId,
      jobSeed: job.id,
    });
    const preparation = prepareStructuredOutput(configuration, plan);
    expect(preparation.status).toBe("ready");
    const candidate = { kind: "structured" as const, configuration, plan, preparation };
    const bound = install(job, bindStructuredOutputAvailability(job, candidate), true);
    expect(deriveOutputAuthorization(bound, candidate).authorized).toBe(true);
    for (const altered of [
      { ...candidate, configuration: { ...configuration } },
      { ...candidate, plan: { ...plan } },
      { ...candidate, preparation: prepareStructuredOutput(configuration, plan) },
    ])
      expect(deriveOutputAuthorization(bound, altered).authorized).toBe(false);
    const badPlan = buildStructuredTransformPlan(configuration, {
      policyId: job.policyId,
      jobSeed: "foreign",
    });
    expect(
      deriveOutputAuthorization(
        install(job, bindStructuredOutputAvailability(job, { ...candidate, plan: badPlan }), true),
        { ...candidate, plan: badPlan }
      ).authorized
    ).toBe(false);
  });
  it("keeps unknown columns blocked; no evidence or acknowledgment can turn preparation into ready", () => {
    const job = createJob({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] });
    const configuration = createStructuredConfiguration({ headers: ["Z7"], rows: [[17], [23]] });
    const plan = buildStructuredTransformPlan(configuration, {
      policyId: job.policyId,
      jobSeed: job.id,
    });
    const preparation = prepareStructuredOutput(configuration, plan);
    expect(preparation.status).toBe("blocked");
    const candidate = { kind: "structured" as const, configuration, plan, preparation };
    const bound = install(job, bindStructuredOutputAvailability(job, candidate), false);
    expect(deriveOutputAuthorization(bound, candidate)).toMatchObject({
      reviewComplete: false,
      authorized: false,
    });
    expect(
      deriveOutputAuthorization(
        install(job, { safeOutputReady: true, confidentialAuditReady: true }, true),
        candidate
      ).authorized
    ).toBe(false);
  });
});
