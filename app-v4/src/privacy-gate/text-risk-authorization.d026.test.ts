import { describe, it, expect } from "vitest";
import { createReviewSession, applyDecision, getFinalText } from "../review/review-domain";
import {
  adjudicateTextFalsePositive,
  canAdjudicateTextFalsePositive,
} from "../review/text-false-positive.d026";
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
  isConfidentialOutputAvailable,
} from "./output-authorization.d026";
import { deriveSingleResultView } from "../export/singleResultModel";
const make = (prefix = "Diagnóstico: ", value = "Espondilitis") =>
  createReviewSession({
    originalText: prefix + value + ". Control estable.",
    detections: [
      {
        type: "NOMBRE",
        start: prefix.length,
        end: prefix.length + value.length,
        proposed: "PAC_001",
        requiresReview: true,
        lowConfidence: true,
      },
    ],
  });
const reason = "Término clínico de diagnóstico, no designa a una persona.";
function bound(s: ReturnType<typeof make>, policy: PrivacyPolicyId = "standard") {
  const job = withReviewState(
    completeProcessing(
      beginProcessing(setPolicy(createJob({ type: "pasted-text", text: s.originalText }), policy))
    ),
    { complete: true }
  );
  return { ...job, outputs: bindSingleOutputAvailability(job, s) };
}
describe("D026 E4a text authority", () => {
  it("does not accept generic restore or a note as a waiver; requires specific contextual adjudication", () => {
    const s = make(),
      id = s.detections[0].id;
    const restored = applyDecision(s, id, "restored", { note: reason });
    const job = bound(restored),
      candidate = { kind: "text" as const, review: restored };
    expect(deriveOutputAuthorization(job, candidate)).toMatchObject({
      reviewComplete: true,
      authorized: false,
      blockers: ["residual-risk-unresolved"],
    });
    expect(deriveSingleResultView(job, restored).safeText).toBeNull();
    expect(isConfidentialOutputAvailable(job, candidate)).toBe(true);
    expect(canAdjudicateTextFalsePositive(s, id, "standard")).toBe(true);
    const accepted = adjudicateTextFalsePositive(s, s, id, "standard", reason);
    const a = deriveOutputAuthorization(bound(accepted), { kind: "text", review: accepted });
    expect(a.authorized).toBe(true);
    expect(a.residualRisk?.findings).toContainEqual({
      code: "adjudicated-false-positive",
      severity: "warning",
      count: 1,
    });
    expect(getFinalText(accepted)).toBe(s.originalText);
    expect(JSON.stringify(a)).not.toContain(reason);
    expect(
      deriveOutputAuthorization(bound(accepted, "strict"), { kind: "text", review: accepted })
        .authorized
    ).toBe(false);
    const copy = {
      ...accepted,
      decisions: { ...accepted.decisions, [id]: { ...accepted.decisions[id] } },
    };
    expect(deriveOutputAuthorization(bound(copy), { kind: "text", review: copy }).authorized).toBe(
      false
    );
    expect(() => adjudicateTextFalsePositive(s, restored, id, "standard", reason)).toThrow();
    expect(() => adjudicateTextFalsePositive(s, s, id, "standard", "no")).toThrow();
  });
  it("refuses person context, duplicates and numeric direct identifiers", () => {
    for (const s of [
      make("Paciente: ", "Persona Ficticia"),
      make("Diagnóstico: ", "612345678"),
      make("Diagnóstico: ", "Control"),
    ]) {
      expect(canAdjudicateTextFalsePositive(s, s.detections[0].id, "standard")).toBe(false);
    }
  });
  it("blocks arbitrary edited direct signals and modified exact ages; no preview", () => {
    const s = make(),
      id = s.detections[0].id;
    for (const replacement of ["persona@example.invalid", "612 345 678", "NHC: 987654321"]) {
      const next = applyDecision(s, id, "modified", { replacement });
      const job = bound(next);
      expect(deriveOutputAuthorization(job, { kind: "text", review: next }).authorized).toBe(false);
      expect(deriveSingleResultView(job, next).safeText).toBeNull();
    }
    const age = createReviewSession({
      originalText: "Edad: 45 años",
      detections: [{ type: "EDAD", subtype: "anios", start: 6, end: 13, proposed: "40-49 años" }],
    });
    const modified = applyDecision(age, age.detections[0].id, "modified", {
      replacement: "46 años",
    });
    expect(
      deriveOutputAuthorization(bound(modified), { kind: "text", review: modified }).authorized
    ).toBe(false);
  });
});
