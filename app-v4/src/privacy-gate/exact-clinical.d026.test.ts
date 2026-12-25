import { describe, it, expect } from "vitest";
import { createReviewSession, applyDecision, getFinalText } from "../review/review-domain";
import {
  availableExactTextTreatment,
  confirmExactTextTreatment,
  confirmedExactTextTreatment,
  hasStagedExactTextTreatment,
} from "../review/text-exact-clinical.d026";
import { createStructuredConfiguration } from "../structured/configuration";
import { buildStructuredTransformPlan } from "../structured/transform-plan";
import { prepareStructuredOutput } from "../structured/transformed-dataset";
import {
  availableExactStructuredTreatment,
  confirmExactStructuredTreatment,
  validateExactStructuredTreatment,
  revokeExactStructuredTreatment,
} from "../structured/exact-clinical.d026";
import { purposeTreatmentAllowed, targetCareDateTreatment } from "./purpose-policy.d026";
import { assessTextResidualRisk } from "./residual-risk.d026";
import { createJob, beginProcessing, completeProcessing, withReviewState } from "../domain/job";
import {
  bindSingleOutputAvailability,
  deriveOutputAuthorization,
} from "./output-authorization.d026";
const session = (prefix: string, value: string, type = "FECHA", subtype = "fecha_completa") =>
  createReviewSession({
    originalText: prefix + value + ".",
    detections: [
      {
        type,
        subtype,
        start: prefix.length,
        end: prefix.length + value.length,
        proposed: "TRATADO",
      },
    ],
  });
const age = () => session("Edad: ", "45 años", "EDAD", "anios");
describe("D026 E3b exact clinical purpose evidence", () => {
  it("allows confirmed exact age in standard and external-ai, but exact care dates only in standard", () => {
    for (const policy of ["standard", "strict", "external-ai", "longitudinal-research", "bogus"]) {
      expect(purposeTreatmentAllowed(policy, "exact-age")).toBe(
        policy === "standard" || policy === "external-ai"
      );
      expect(purposeTreatmentAllowed(policy, "exact-care-date")).toBe(policy === "standard");
      expect(purposeTreatmentAllowed(policy, "care-date-shift")).toBe(
        policy === "longitudinal-research"
      );
    }
    expect(targetCareDateTreatment("external-ai")).toBe("care-date-month");
    expect(targetCareDateTreatment("longitudinal-research")).toBe("care-date-shift");
  });
  it("requires a real completed age or an explicit, unambiguous care date and a valid calendar date", () => {
    for (const [prefix, value, want] of [
      ["Fecha de visita: ", "12/03/2024", "exact-care-date"],
      ["Consulta el ", "2024-03-12", "exact-care-date"],
      ["Fecha de nacimiento: ", "12/03/1984", null],
      ["Fecha: ", "12/03/2024", null],
      ["Próxima consulta el ", "12/03/2024", null],
      ["Fecha de visita: ", "31/02/2024", null],
      ["Fecha de visita: ", "12/03/24", null],
    ] as const) {
      const s = session(prefix, value);
      expect(availableExactTextTreatment(s, s.detections[0].id, "standard"), prefix + value).toBe(
        want
      );
    }
    const s = age(),
      id = s.detections[0].id;
    expect(availableExactTextTreatment(s, id, "standard")).toBe("exact-age");
    expect(availableExactTextTreatment(s, id, "strict")).toBeNull();
    const duration = session("Tratamiento desde hace ", "45 años", "EDAD", "anios");
    expect(availableExactTextTreatment(duration, duration.detections[0].id, "standard")).toBeNull();
    const invalid = session("Edad: ", "999 años", "EDAD", "anios");
    expect(availableExactTextTreatment(invalid, invalid.detections[0].id, "standard")).toBeNull();
  });
  it("binds exact text to a canonical decision, not an arbitrary edit; authorizes exact text only after the residual check in E4", () => {
    const pending = age(),
      id = pending.detections[0].id;
    const confirmed = confirmExactTextTreatment(pending, pending, id, "exact-age", "standard");
    expect(getFinalText(confirmed)).toBe(pending.originalText);
    expect(confirmedExactTextTreatment(confirmed, id, "standard")).toBe("exact-age");
    expect(confirmedExactTextTreatment(confirmed, id, "strict")).toBeNull();
    expect(
      assessTextResidualRisk(confirmed, "standard").findings.some(
        (f) => f.code === "quasi-values-retained"
      )
    ).toBe(true);
    const job = withReviewState(
      completeProcessing(
        beginProcessing(createJob({ type: "pasted-text", text: pending.originalText }))
      ),
      { complete: true }
    );
    const bound = { ...job, outputs: bindSingleOutputAvailability(job, confirmed) };
    expect(bound.outputs.safeOutputReady).toBe(true);
    expect(deriveOutputAuthorization(bound, { kind: "text", review: confirmed })).toMatchObject({
      authorized: true,
      blockers: [],
    });
    const reset = applyDecision(confirmed, id, "pending");
    expect(hasStagedExactTextTreatment(reset)).toBe(false);
    const edited = applyDecision(reset, id, "modified", { replacement: "45 años" });
    expect(confirmedExactTextTreatment(edited, id, "standard")).toBeNull();
    expect(
      assessTextResidualRisk(edited, "standard").findings.some(
        (f) => f.code === "exact-age-date-unconfirmed"
      )
    ).toBe(true);
    expect(() => confirmExactTextTreatment(pending, reset, id, "exact-age", "standard")).toThrow();
    const external = confirmExactTextTreatment(pending, pending, id, "exact-age", "external-ai");
    expect(confirmedExactTextTreatment(external, id, "external-ai")).toBe("exact-age");
    expect(assessTextResidualRisk(external, "external-ai").checksPassed).toBe(true);
    expect(assessTextResidualRisk(edited, "external-ai").checksPassed).toBe(false);
    expect(assessTextResidualRisk(external, "strict").checksPassed).toBe(false);
    expect(confirmedExactTextTreatment(external, id, "standard")).toBeNull();
    expect(confirmedExactTextTreatment(confirmed, id, "external-ai")).toBeNull();
  });
  it("validates every structured cell and only confirmed schema roles, never birth or arbitrary numbers", () => {
    const configuration = createStructuredConfiguration({
      headers: ["Edad", "Fecha_Visita", "Fecha_Nacimiento", "Variable_X"],
      rows: [
        [45, "2024-01-01", "1980-01-01", 1],
        [46, "2025-01-01", "1980-01-01", 2],
      ],
    });
    const scopeFor = (policyId: "standard" | "strict" | "external-ai") => {
      const plan = buildStructuredTransformPlan(configuration, { policyId, jobSeed: "synthetic" });
      return Object.freeze({
        jobId: "synthetic",
        configuration,
        plan,
        preparation: prepareStructuredOutput(configuration, plan),
      });
    };
    const scope = scopeFor("standard");
    expect(availableExactStructuredTreatment(scope, 0)).toBe("exact-age");
    expect(availableExactStructuredTreatment(scope, 1)).toBe("exact-care-date");
    expect(availableExactStructuredTreatment(scope, 2)).toBeNull();
    expect(availableExactStructuredTreatment(scope, 3)).toBeNull();
    expect(availableExactStructuredTreatment(scopeFor("strict"), 0)).toBeNull();
    const external = scopeFor("external-ai");
    expect(availableExactStructuredTreatment(external, 0)).toBe("exact-age");
    expect(availableExactStructuredTreatment(external, 1)).toBeNull();
    expect(availableExactStructuredTreatment(external, 2)).toBeNull();
    const r = confirmExactStructuredTreatment(scope, scope, 1, "exact-care-date")!;
    expect(validateExactStructuredTreatment(scope, r)).toBe(true);
    expect(validateExactStructuredTreatment({ ...scope }, r)).toBe(false);
    expect(validateExactStructuredTreatment(scope, { ...r })).toBe(false);
    revokeExactStructuredTreatment(r);
    expect(validateExactStructuredTreatment(scope, r)).toBe(false);
    const contaminated = createStructuredConfiguration({
      headers: ["Edad", "Fecha_Visita"],
      rows: [
        [45, "2024-01-01"],
        [999, "2024-02-31"],
      ],
    });
    const plan = buildStructuredTransformPlan(contaminated, {
      policyId: "standard",
      jobSeed: "synthetic",
    });
    const bad = {
      jobId: "synthetic",
      configuration: contaminated,
      plan,
      preparation: prepareStructuredOutput(contaminated, plan),
    };
    expect(availableExactStructuredTreatment(bad, 0)).toBeNull();
    expect(availableExactStructuredTreatment(bad, 1)).toBeNull();
  });
});
