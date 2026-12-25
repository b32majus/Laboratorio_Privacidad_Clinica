import { describe, it, expect } from "vitest";
import { createReviewSession, applyDecision } from "../review/review-domain";
import {
  createJob,
  beginProcessing,
  completeProcessing,
  withReviewState,
  setPolicy,
  type PrivacyPolicyId,
} from "../domain/job";
import {
  bindSingleOutputAvailability,
  deriveOutputAuthorization,
} from "./output-authorization.d026";
import { deriveSingleResultView } from "../export/singleResultModel";
import { createStructuredConfiguration } from "../structured/configuration";
import { buildStructuredTransformPlan } from "../structured/transform-plan";
import { prepareStructuredOutput } from "../structured/transformed-dataset";
import { assessStructuredResidualRisk } from "./residual-risk.d026";
function authorize(
  type: string,
  original: string,
  replacement: string,
  policy: PrivacyPolicyId,
  proposed: string
) {
  const prefix =
    type === "FECHA" ? "Fecha de nacimiento: " : type === "EDAD" ? "Edad: " : "Paciente: ";
  const s = createReviewSession({
    originalText: prefix + original,
    detections: [
      {
        type,
        subtype: type === "FECHA" ? "fecha_completa" : type === "EDAD" ? "anios" : "paciente",
        start: prefix.length,
        end: prefix.length + original.length,
        proposed,
      },
    ],
  });
  const review = applyDecision(s, s.detections[0].id, "modified", { replacement });
  const base = withReviewState(
    completeProcessing(
      beginProcessing(setPolicy(createJob({ type: "pasted-text", text: s.originalText }), policy))
    ),
    { complete: true }
  );
  const job = { ...base, outputs: bindSingleOutputAvailability(base, review) };
  return {
    authorization: deriveOutputAuthorization(job, { kind: "text", review }),
    view: deriveSingleResultView(job, review),
  };
}
const policies = ["standard", "strict", "external-ai", "longitudinal-research"] as const;
describe("E4d independent findings: synthetic regression witnesses", () => {
  it.each(policies)("denies rewritten complete birth dates in %s", (policy) => {
    for (const replacement of [
      "12 de marzo de 1954",
      "12 marzo 1954",
      "1954.03.12",
      "12.03.1954",
      "Fecha: 12 de marzo de 1954",
      "12/03/1954",
    ]) {
      const { authorization, view } = authorize(
        "FECHA",
        "12/03/1954",
        replacement,
        policy,
        "03/1954"
      );
      expect(authorization.authorized, replacement).toBe(false);
      expect(view.safeText).toBeNull();
    }
    expect(
      authorize("FECHA", "12/03/1954", "marzo de 1954", policy, "03/1954").authorization.authorized
    ).toBe(true);
  });
  it("rejects exact date/age reintroduced in a different detection, preserves genuine age bands", () => {
    expect(
      authorize("NOMBRE", "Persona Ficticia", "12 de marzo de 1954", "external-ai", "PAC_001")
        .authorization.authorized
    ).toBe(false);
    expect(
      authorize("EDAD", "45 años", "Edad aproximada: 46 años", "standard", "40-49 años")
        .authorization.authorized
    ).toBe(false);
    expect(
      authorize("EDAD", "45 años", "cuarenta y cinco años", "standard", "40-49 años").authorization
        .authorized
    ).toBe(false);
    expect(
      authorize("EDAD", "45 años", "45–49 años", "standard", "40-49 años").authorization.authorized
    ).toBe(true);
  });
  it("rejects degenerate or disallowed age bands disguised as generalization", () => {
    expect(
      authorize("EDAD", "45 años", "45–45 años", "standard", "40-49 años").authorization.authorized
    ).toBe(false);
    expect(
      authorize("EDAD", "45 años", "45–49 años", "external-ai", "40-49 años").authorization
        .authorized
    ).toBe(false);
    expect(
      authorize("EDAD", "45 años", "40–49 años", "external-ai", "40-49 años").authorization
        .authorized
    ).toBe(true);
  });
  function table(ids: string[] = ["7", "77"]) {
    const configuration = createStructuredConfiguration(
      { headers: ["NHC", "Diagnostico"], rows: ids.map((id) => [id, "Asma"]) },
      { selectedPatientIdColumn: "NHC" }
    );
    const plan = buildStructuredTransformPlan(configuration, {
      policyId: "standard",
      jobSeed: "synthetic",
    });
    const prep = prepareStructuredOutput(configuration, plan);
    if (prep.status !== "ready") throw Error("fixture");
    const assess = (value: string) =>
      assessStructuredResidualRisk(configuration, plan, {
        ...prep.output.safe,
        rows: prep.output.safe.rows.map((r, i) => (i === 0 ? [...r.slice(0, -1), value] : r)),
      });
    return assess;
  }
  it("matches short protected identifiers at Unicode boundaries, not inside unrelated numbers", () => {
    const assess = table();
    for (const value of ["paciente 77", "paciente 7", "NHC: 77.", "referencia (77)", "77"]) {
      expect(assess(value).findings, value).toContainEqual({
        code: "direct-original-retained",
        severity: "blocker",
        count: 1,
      });
    }
    expect(assess("Control 1770").checksPassed).toBe(true);
  });
  it("allows strictly literal negative clinical quantities and still blocks formula-like strings", () => {
    const assess = table(["FICTICIO_001", "FICTICIO_002"]);
    for (const value of ["-3,2 kg", "-3.2", "-12", "-0,5 mg", " -3,2 kg"]) {
      expect(assess(value).checksPassed, value).toBe(true);
    }
    for (const value of [
      "-1+1",
      "-SUM(A1:A2)",
      "-3 kg+1",
      "-1E2",
      "=1+1",
      "+1+1",
      "@SUM(A1)",
      "\t-3,2 kg",
      "\n-3.2",
    ]) {
      expect(assess(value).findings, value).toContainEqual({
        code: "formula-like-cell",
        severity: "blocker",
        count: 1,
      });
    }
  });
});
