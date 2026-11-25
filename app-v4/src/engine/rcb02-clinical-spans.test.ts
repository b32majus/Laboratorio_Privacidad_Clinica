import { describe, expect, it } from "vitest";
import { createRegistryEngine } from "./registry-engine";
import { createReviewSessionFromProcessor } from "../../../js/domain/from-processor.js";
import {
  applyDecision,
  createReviewSession,
  getPendingDetections,
  type ReviewSession,
} from "../review/review-domain";
import { buildSafeOutput } from "../output/safe-output";
import { assessTextResidualRisk } from "../privacy-gate/residual-risk.d026";

const policies = ["standard", "strict", "external-ai", "longitudinal-research"] as const;
type Policy = (typeof policies)[number];

function reviewed(text: string, policyId: Policy) {
  const { result } = createRegistryEngine().process({ text, policyId, context: { mode: "fresh" } });
  let session = createReviewSessionFromProcessor(result) as ReviewSession;
  for (const detection of getPendingDetections(session)) {
    session = applyDecision(session, detection.id, "accepted");
  }
  const safe = buildSafeOutput(session);
  return { result, safe, risk: assessTextResidualRisk(session, policyId, safe) };
}

describe.each(policies)("RC-B F-036/F-021 %s", (policyId) => {
  it("preserves a medication after the abbreviation for hours", () => {
    const text = "Pauta: 5 mg cada 12 h. Prednisona 2,5 mg cada 24 horas. No suspender.";
    const { result, safe, risk } = reviewed(text, policyId);
    expect(
      result.entities.some((e) => e.subtype === "hospital" && e.text.includes("Prednisona"))
    ).toBe(false);
    expect(safe.text).toContain("5 mg cada 12 h. Prednisona 2,5 mg cada 24 horas. No suspender.");
    expect(risk.checksPassed).toBe(true);
  });
  it("preserves clinical clauses following a labelled identity document", () => {
    const marker = "12345678-A";
    const clinical = "no presenta alergias. Dosis: 0,5 mg.";
    const { safe, risk } = reviewed("Documento: " + marker + "; " + clinical, policyId);
    expect(safe.text).not.toContain(marker);
    expect(safe.text).toContain(clinical);
    expect(risk.checksPassed).toBe(true);
  });
  it("preserves explicit hospital recognition as well as medication", () => {
    const text = "Derivado al Hospital Santa Aurora. Administrar 2,5 mg cada 8 h. No suspender.";
    const { safe, risk } = reviewed(text, policyId);
    expect(safe.text).not.toContain("Santa Aurora");
    expect(safe.text).toContain("Administrar 2,5 mg cada 8 h. No suspender.");
    expect(risk.checksPassed).toBe(true);
  });
});

describe.each(policies)("RC-B F-020 %s", (policyId) => {
  for (const [label, marker] of [
    ["NHC-", "99001234"],
    ["CIP-", "ABCD9900123456"],
  ] as const) {
    it("protects a labelled " + label + " without deleting the clinical clause", () => {
      const { safe, risk } = reviewed(label + " " + marker + ". Control estable.", policyId);
      expect(safe.text).not.toContain(marker);
      expect(safe.text).toContain("Control estable.");
      expect(risk.checksPassed).toBe(true);
    });
    it("residual gate refuses a missed " + label + " independently of detector output", () => {
      const session = createReviewSession({ originalText: label + " " + marker, detections: [] });
      const risk = assessTextResidualRisk(session, policyId, buildSafeOutput(session));
      expect(risk.checksPassed).toBe(false);
      expect(
        risk.findings.some((f) => f.code === "direct-signal" && f.severity === "blocker")
      ).toBe(true);
    });
  }
});
