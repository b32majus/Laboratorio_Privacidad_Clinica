import { afterEach, describe, it, expect, vi } from "vitest";
import {
  createStructuredConfiguration,
  applyStructuredBulkClasses,
  overrideColumnClass,
  overrideColumnAction,
} from "./configuration";
import { buildStructuredTransformPlan } from "./transform-plan";
import {
  assessPendingClinicalCandidate,
  activateClinicalCandidate,
  isActivatedClinicalPreparation,
  getClinicalCandidateAssessment,
  prepareStructuredOutput,
  computeStructuredOutput,
} from "./transformed-dataset";
import {
  confirmClinicalPreservationDecision,
  transferClinicalPreservationDecision,
  revokeClinicalPreservationDecision,
} from "./clinical-preservation-decision.d026";
import {
  confirmExactStructuredTreatment,
  transferExactStructuredTreatments,
} from "./exact-clinical.d026";
import { createJob, withReviewState, type PrivacyPolicyId } from "../domain/job";
import {
  bindStructuredOutputAvailability,
  deriveOutputAuthorization,
} from "../privacy-gate/output-authorization.d026";
import * as risk from "../privacy-gate/residual-risk.d026";
afterEach(() => vi.restoreAllMocks());
function setup(
  policyId: PrivacyPolicyId = "standard",
  extra = false,
  group = false,
  ids = ["FICTICIO_001", "FICTICIO_002"]
) {
  const configuration0 = createStructuredConfiguration(
    {
      headers: ["NHC", "DLQI", "Edad", "Fecha_Visita", ...(extra ? ["Variable_X"] : [])],
      rows: [
        [ids[0], 12, 45, "2024-01-01", ...(extra ? [1] : [])],
        [ids[1], 0, 46, "2025-02-02", ...(extra ? [0] : [])],
      ],
    },
    { selectedPatientIdColumn: "NHC", dateRoles: { 3: "visit" } }
  );
  const base =
    policyId === "standard"
      ? configuration0
      : overrideColumnAction(
          overrideColumnClass(configuration0, 2, "quasi-identifier"),
          2,
          "age-band-10"
        );
  const configuration = group ? applyStructuredBulkClasses(base, [4], "sensitive") : base;
  const job = createJob({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] });
  const opts = { policyId, jobSeed: job.id };
  const plan = buildStructuredTransformPlan(configuration, opts);
  const scope = Object.freeze({
    jobId: job.id,
    configuration,
    plan,
    preparation: prepareStructuredOutput(configuration, plan),
  });
  const clinical = confirmClinicalPreservationDecision(scope, scope, [1], [])!;
  const exact =
    policyId === "standard"
      ? [
          confirmExactStructuredTreatment(scope, scope, 2, "exact-age")!,
          confirmExactStructuredTreatment(scope, scope, 3, "exact-care-date")!,
        ]
      : [];
  const staged = buildStructuredTransformPlan(configuration, {
    ...opts,
    clinicalPreservation: { scope, decision: clinical },
    ...(exact.length ? { exactClinical: { scope, decisions: exact } } : {}),
  });
  const next = Object.freeze({
    ...scope,
    plan: staged,
    preparation: prepareStructuredOutput(configuration, staged),
  });
  expect(transferClinicalPreservationDecision(scope, next, clinical)).toBe(true);
  if (exact.length) expect(transferExactStructuredTreatments(scope, next, exact)).toBe(true);
  return { job, scope, next, clinical, exact };
}
describe("D026 E3c isolated clinical candidate", () => {
  it("evaluates the actual candidate with exact values, returns no artifact and cannot authorize", () => {
    const spy = vi.spyOn(risk, "assessStructuredResidualRisk");
    const { job, next, clinical, exact } = setup();
    const assessment = assessPendingClinicalCandidate(next, clinical, exact);
    expect(assessment.status).toBe("evaluated");
    expect(assessment.report?.checksPassed).toBe(true);
    expect(assessment.report?.findings).toContainEqual({
      code: "clinical-values-retained",
      severity: "warning",
      count: 1,
    });
    expect(assessment.report?.findings).toContainEqual({
      code: "quasi-values-retained",
      severity: "warning",
      count: 2,
    });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][2]).toEqual({
      kind: "structured-safe-dataset",
      headers: ["ID_ESTUDIO", "DLQI", "Edad", "Fecha_Visita"],
      rows: [
        ["PAC_001", 12, 45, "2024-01-01"],
        ["PAC_002", 0, 46, "2025-02-02"],
      ],
    });
    expect(JSON.stringify(assessment)).not.toMatch(/FICTICIO|2024-01-01|PAC_001/);
    expect(Object.keys(assessment).sort()).toEqual(["reasons", "report", "status"]);
    expect(next.preparation).toMatchObject({ status: "blocked", output: null });
    const bound = {
      ...withReviewState(job, { complete: false }),
      outputs: bindStructuredOutputAvailability(job, { kind: "structured", ...next }),
    };
    const a = deriveOutputAuthorization(bound, { kind: "structured", ...next });
    expect(a.authorized).toBe(false);
    expect(a.residualRisk).toBe(assessment.report);
    expect(
      deriveOutputAuthorization(bound, { kind: "structured", ...next, plan: { ...next.plan } })
        .residualRisk
    ).toBeNull();
    expect(() =>
      computeStructuredOutput(next.configuration, { ...next.plan, dispositionsReady: true })
    ).toThrow();
  });
  it("activates only the assessed canonical preparation and revokes its authority on receipt invalidation", () => {
    const { job, next, clinical, exact } = setup();
    const activated = activateClinicalCandidate(next, clinical, exact);
    expect(activated.preparation.status).toBe("ready");
    if (activated.preparation.status !== "ready") throw Error("fixture must activate");
    expect(activated.preparation.output.safe.rows).toEqual([
      ["PAC_001", 12, 45, "2024-01-01"],
      ["PAC_002", 0, 46, "2025-02-02"],
    ]);
    const candidate = { kind: "structured" as const, ...activated };
    const bound = {
      ...withReviewState(job, { complete: true }),
      outputs: bindStructuredOutputAvailability(job, candidate),
    };
    expect(deriveOutputAuthorization(bound, candidate).authorized).toBe(true);
    expect(
      isActivatedClinicalPreparation(activated.configuration, activated.plan, activated.preparation)
    ).toBe(true);
    expect(
      isActivatedClinicalPreparation(activated.configuration, activated.plan, {
        ...activated.preparation,
      })
    ).toBe(false);
    expect(activateClinicalCandidate(next, clinical, exact)).toBe(next);
    revokeClinicalPreservationDecision(clinical);
    expect(deriveOutputAuthorization(bound, candidate).authorized).toBe(false);
  });
  it("preserves an explicitly confirmed clinical scalar equal to a short patient ID, without exempting injected values", () => {
    const spy = vi.spyOn(risk, "assessStructuredResidualRisk");
    const { job, next, clinical, exact } = setup("standard", false, false, ["12", "0"]);
    const assessment = assessPendingClinicalCandidate(next, clinical, exact);
    expect(assessment.report?.checksPassed).toBe(true);
    const [config, plan, safe, evidence] = spy.mock.calls[0];
    expect(safe.rows.map((r) => r.slice(0, 2))).toEqual([
      ["PAC_001", 12],
      ["PAC_002", 0],
    ]);
    for (const [index, value] of [
      [0, "12"],
      [1, 0],
      [1, "NHC: 12"],
      [1, "12 mg"],
      [2, 12],
    ] as const) {
      const rows = safe.rows.map((row, i) =>
        i === 0 ? row.map((v, j) => (j === index ? value : v)) : row
      );
      expect(
        risk.assessStructuredResidualRisk(config, plan, { ...safe, rows }, evidence).checksPassed
      ).toBe(false);
    }
    expect(risk.assessStructuredResidualRisk(config, plan, safe).checksPassed).toBe(false);
    expect(
      risk.assessStructuredResidualRisk(
        config,
        plan,
        { ...safe, headers: ["12", ...safe.headers.slice(1)] },
        evidence
      ).checksPassed
    ).toBe(false);
    const activated = activateClinicalCandidate(next, clinical, exact);
    expect(activated.preparation.status).toBe("ready");
    const candidate = { kind: "structured" as const, ...activated };
    const bound = {
      ...withReviewState(job, { complete: true }),
      outputs: bindStructuredOutputAvailability(job, candidate),
    };
    expect(deriveOutputAuthorization(bound, candidate).authorized).toBe(true);
    revokeClinicalPreservationDecision(clinical);
    expect(deriveOutputAuthorization(bound, candidate).authorized).toBe(false);
  });
  it("assesses External AI at month precision on the unified policy", () => {
    const spy = vi.spyOn(risk, "assessStructuredResidualRisk");
    const { next, clinical, exact } = setup("external-ai");
    expect(next.plan.requiresPatientIdForShift).toBe(false);
    const assessment = assessPendingClinicalCandidate(next, clinical, exact);
    expect(assessment.status).toBe("evaluated");
    expect(spy.mock.calls[0][2].rows.map((r) => r[3])).toEqual(["2024-01", "2025-02"]);
    expect(next.preparation.status).toBe("blocked");
  });
  it("refuses incomplete selection, legacy group classification, stale and forged receipts", () => {
    for (const group of [false, true]) {
      const { next, clinical, exact } = setup("standard", true, group);
      expect(assessPendingClinicalCandidate(next, clinical, exact).status).toBe("blocked");
    }
    const { next, clinical, exact } = setup();
    expect(assessPendingClinicalCandidate(next, { ...clinical }, exact).status).toBe("blocked");
    expect(
      assessPendingClinicalCandidate(next, clinical, exact, {
        outputOptions: { studyIdPrefix: "OTHER", addVisitNumber: false },
      }).status
    ).toBe("blocked");
    revokeClinicalPreservationDecision(clinical);
    expect(assessPendingClinicalCandidate(next, clinical, exact).status).toBe("blocked");
  });
  it("never attaches a report or readiness to a copied or foreign preparation", () => {
    const { job, next } = setup();
    const cfg = createStructuredConfiguration({ headers: ["Diagnostico"], rows: [["Asma"]] });
    const plan = buildStructuredTransformPlan(cfg, { policyId: job.policyId, jobSeed: job.id });
    const ready = prepareStructuredOutput(cfg, plan);
    expect(ready.status).toBe("ready");
    for (const candidate of [
      { kind: "structured" as const, configuration: cfg, plan, preparation: { ...ready } },
      { kind: "structured" as const, configuration: next.configuration, plan, preparation: ready },
    ]) {
      const bound = {
        ...withReviewState(job, { complete: true }),
        outputs: bindStructuredOutputAvailability(job, candidate),
      };
      expect(deriveOutputAuthorization(bound, candidate)).toMatchObject({
        authorized: false,
        residualRisk: null,
      });
    }
    expect(
      getClinicalCandidateAssessment(next.configuration, next.plan, { ...next.preparation })
    ).toBeNull();
  });
});
