import { describe, it, expect } from "vitest";
import { createReviewSession, applyDecision, getFinalText, canFinalize } from "./review-domain";
import {
  availableTextLocationTreatments,
  confirmTextLocationTreatment,
} from "./text-location.d026";
const make = (
  originalText = "Hospital Ficticio",
  subtype = "hospital",
  proposed = "Centro A",
  extras: Record<string, unknown> = {}
) =>
  createReviewSession({
    originalText,
    detections: [
      { type: "UBICACION", subtype, start: 0, end: originalText.length, proposed, ...extras },
    ],
  });
describe("D026 D2 narrative location authority", () => {
  it.each([
    ["Hospital Ficticio", "hospital", "Centro A", "Centro Sanitario"],
    ["Localidad Ficticia", "ciudad", "Ciudad B", "Zona Geografica"],
  ])("reuses existing alias and common coarse label: %s", (original, subtype, alias, generic) => {
    const s = make(original, subtype, alias),
      id = s.detections[0].id;
    expect(availableTextLocationTreatments(s, id, "standard")).toEqual([
      { action: "pseudonymize", label: alias },
      { action: "generalize", label: generic },
      { action: "remove", label: "" },
    ]);
    expect(s.decisions).toEqual({});
    for (const [action, label] of [
      ["pseudonymize", alias],
      ["generalize", generic],
      ["remove", ""],
    ]) {
      const next = confirmTextLocationTreatment(s, s, id, action, "standard");
      expect(getFinalText(next)).toBe(label);
      expect(canFinalize(applyDecision(next, id, "pending"))).toBe(false);
    }
  });
  it.each(["strict", "external-ai", "longitudinal-research"] as const)(
    "does not introduce alias under %s",
    (policy) => {
      const s = make(),
        id = s.detections[0].id;
      expect(availableTextLocationTreatments(s, id, policy)).toEqual([
        { action: "generalize", label: "Centro Sanitario" },
        { action: "remove", label: "" },
      ]);
      expect(() => confirmTextLocationTreatment(s, s, id, "pseudonymize", policy)).toThrow();
    }
  );
  it("never invents or reuses an unverified alias", () => {
    for (const proposal of ["Hospital Ficticio", "Ciudad A", "Centro Sanitario", ""]) {
      const s = make("Hospital Ficticio", "hospital", proposal);
      expect(
        availableTextLocationTreatments(s, s.detections[0].id, "standard").map((x) => x.action)
      ).toEqual(["generalize", "remove"]);
    }
    const collision = make("Centro A", "hospital", "Centro A");
    expect(
      availableTextLocationTreatments(collision, collision.detections[0].id, "standard").map(
        (x) => x.action
      )
    ).not.toContain("pseudonymize");
  });
  it("rejects stale, already decided, ambiguous, overlapping or unknown input", () => {
    const s = make(),
      id = s.detections[0].id;
    expect(() => confirmTextLocationTreatment(make(), s, id, "generalize", "standard")).toThrow();
    expect(() => confirmTextLocationTreatment(s, s, id, "keep", "standard")).toThrow();
    expect(availableTextLocationTreatments(s, id, "unknown")).toEqual([]);
    const done = applyDecision(s, id, "accepted");
    expect(availableTextLocationTreatments(done, id, "standard")).toEqual([]);
    for (const extras of [
      { source: "manual" },
      { lowConfidence: true },
      { requiresReview: false },
      { subtype: "contexto" },
      { type: "NOMBRE" },
    ]) {
      const x = make("Hospital Ficticio", "hospital", "Centro A", extras);
      expect(availableTextLocationTreatments(x, x.detections[0].id, "standard")).toEqual([]);
    }
    const x = createReviewSession({
      originalText: "Hospital Ficticio",
      detections: [
        { type: "UBICACION", subtype: "hospital", start: 0, end: 17, proposed: "Centro A" },
        { type: "SOSPECHOSO", start: 0, end: 8, proposed: "" },
      ],
    });
    expect(availableTextLocationTreatments(x, x.detections[0].id, "standard")).toEqual([]);
  });
});
