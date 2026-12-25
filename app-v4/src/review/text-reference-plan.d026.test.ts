import { describe, it, expect } from "vitest";
import { createReviewSession, applyDecision, canFinalize } from "./review-domain";
import {
  eligibleReferenceCandidates,
  previewReferenceIdentityPlan,
  confirmReferenceIdentityPlan,
  getTextIdentityGroups,
  undoTextIdentityGroup,
  assertTextIdentityDecisionAllowed,
  type ReferenceKind,
} from "./text-identity.d026";
import { buildConfidentialAudit, isConfidentialAudit } from "../output/confidential-audit";
import { buildSafeOutput } from "../output/safe-output";
import { serializeConfidentialAudit } from "../output/confidential-audit-serializer";
function fixture(parts: readonly { text: string; value: string; kind: string; low?: boolean }[]) {
  const originalText = parts.map((p) => p.text).join(". ");
  let offset = 0;
  return createReviewSession({
    originalText,
    detections: parts.map((p) => {
      const start = offset + p.text.indexOf(p.value);
      offset += p.text.length + 2;
      return {
        type: p.kind === "paciente" ? "NOMBRE" : "IDENTIFICADOR",
        subtype: p.kind,
        start,
        end: start + p.value.length,
        proposed: p.kind === "paciente" ? "Paciente 1" : "",
        lowConfidence: p.low,
      };
    }),
  });
}
const nhc = (value: string) => ({ text: "NHC: " + value, value, kind: "nhc" });
const name = (value: string) => ({ text: "Paciente: " + value, value, kind: "paciente" });
const dni = (value: string) => ({ text: "DNI: " + value, value, kind: "dni" });
function apply(s: ReturnType<typeof fixture>, kind: ReferenceKind) {
  const ids = eligibleReferenceCandidates(s, kind).map((d) => d.id);
  const plan = previewReferenceIdentityPlan(s, kind, ids, "standard");
  return { plan, ids, next: confirmReferenceIdentityPlan(s, s, kind, ids, "standard", plan) };
}
describe("B1 reference-only identity authority", () => {
  it("single NHC needs no name; repeated exact references share code, distinct ones do not", () => {
    const s = fixture([nhc("00012345"), nhc("00067890"), nhc("00012345")]);
    const { plan, next } = apply(s, "nhc");
    expect(plan.map((g) => g.code)).toEqual(["PAC_001", "PAC_002"]);
    expect(plan[0].memberIds).toEqual([s.detections[0].id, s.detections[2].id]);
    expect(s.decisions).toEqual({});
    expect(canFinalize(next)).toBe(true);
    expect(buildSafeOutput(next).text).toBe("NHC: PAC_001. NHC: PAC_002. NHC: PAC_001");
    const audit = buildConfidentialAudit(next);
    expect(isConfidentialAudit(audit)).toBe(true);
    expect(audit.identityGroups).toEqual(plan);
    expect(serializeConfidentialAudit(audit)).toContain("00012345");
    expect(JSON.stringify(buildSafeOutput(next))).not.toMatch(
      /00012345|00067890|referenceId|memberIds/
    );
    expect(() => assertTextIdentityDecisionAllowed(next, s.detections[0].id, "restored")).toThrow();
    const undone = undoTextIdentityGroup(next, next, "PAC_001", "standard");
    expect(canFinalize(undone)).toBe(false);
    expect(undone.decisions[s.detections[1].id]?.replacement).toBe("PAC_002");
    expect(getTextIdentityGroups(undone)).toHaveLength(1);
    expect(apply(undone, "nhc").plan[0].code).toBe("PAC_001");
  });
  it("one DNI or one patient name suffices; matching names never imply one patient", () => {
    for (const [kind, parts] of [
      ["dni", [dni("12345670A")]],
      ["paciente", [name("Persona Ficticia")]],
    ] as const) {
      const s = fixture(parts),
        { next, plan } = apply(s, kind);
      expect(plan).toHaveLength(1);
      expect(buildSafeOutput(next).text).toContain("PAC_001");
      expect(buildSafeOutput(next).text).not.toContain(parts[0].value);
      expect(isConfidentialAudit(buildConfidentialAudit(next))).toBe(true);
    }
    const s = fixture([name("Persona Ficticia"), name("Persona Ficticia")]);
    expect(apply(s, "paciente").plan.map((g) => g.code)).toEqual(["PAC_001", "PAC_002"]);
  });
  it("rejects partial repeated selection, low confidence, stale plans, wrong policy and a different authority", () => {
    const s = fixture([nhc("00012345"), nhc("00012345"), dni("12345670A")]);
    const ids = s.detections.slice(0, 2).map((d) => d.id);
    expect(() => previewReferenceIdentityPlan(s, "nhc", [ids[0]], "standard")).toThrow();
    const plan = previewReferenceIdentityPlan(s, "nhc", ids, "standard");
    for (const policy of ["strict", "external-ai", "longitudinal-research", "unknown"])
      expect(() => previewReferenceIdentityPlan(s, "nhc", ids, policy)).toThrow();
    expect(() =>
      confirmReferenceIdentityPlan(s, s, "nhc", ids, "standard", [{ ...plan[0], code: "PAC_999" }])
    ).toThrow();
    const partial = applyDecision(s, ids[0], "accepted");
    expect(() => confirmReferenceIdentityPlan(partial, s, "nhc", ids, "standard", plan)).toThrow();
    expect(() => previewReferenceIdentityPlan(partial, "nhc", [ids[1]], "standard")).toThrow();
    const next = confirmReferenceIdentityPlan(s, s, "nhc", ids, "standard", plan);
    expect(() =>
      previewReferenceIdentityPlan(next, "dni", [s.detections[2].id], "standard")
    ).toThrow();
    const low = fixture([{ ...nhc("00012345"), low: true }]);
    expect(eligibleReferenceCandidates(low, "nhc")).toEqual([]);
  });
  it("does not use generic professional identity codes or incomplete references", () => {
    const s = fixture([
      { text: "Código de profesional: PR-0123", value: "PR-0123", kind: "codigo_identidad" },
      { text: "ID paciente: PAT-001", value: "PAT-001", kind: "codigo_identidad" },
      { text: "NHC: 123456789", value: "12345", kind: "nhc" },
    ]);
    expect(eligibleReferenceCandidates(s, "codigo_identidad").map((d) => d.original)).toEqual([
      "PAT-001",
    ]);
    expect(eligibleReferenceCandidates(s, "nhc")).toEqual([]);
  });
  it("rejects tampered confidential mapping and allocation collisions", () => {
    const s = fixture([
      nhc("00012345"),
      { text: "PAC_001. NHC: 00067890", value: "00067890", kind: "nhc" },
    ]);
    const { next, plan } = apply(s, "nhc");
    expect(plan.map((g) => g.code)).toEqual(["PAC_002", "PAC_003"]);
    const audit = buildConfidentialAudit(next);
    expect(
      isConfidentialAudit({
        ...audit,
        identityGroups: [{ ...plan[0], referenceKind: "dni" }, plan[1]],
      })
    ).toBe(false);
    expect(
      isConfidentialAudit({ ...audit, identityGroups: [{ ...plan[0], code: "PAC_999" }, plan[1]] })
    ).toBe(false);
  });
});
