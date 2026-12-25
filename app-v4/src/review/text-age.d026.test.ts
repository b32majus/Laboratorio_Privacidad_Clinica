import { describe, it, expect } from "vitest";
import { createReviewSession, applyDecision, getFinalText, canFinalize } from "./review-domain";
import { availableTextAgeBands, confirmTextAgeBand } from "./text-age.d026";
const make = (originalText = "47 años", extras: Record<string, unknown> = {}) =>
  createReviewSession({
    originalText,
    detections: [
      {
        type: "EDAD",
        subtype: "anios",
        start: 0,
        end: originalText.length,
        proposed: "40–49 años",
        ...extras,
      },
    ],
  });
describe("D026 D1b canonical narrative age decision", () => {
  it("offers compatible labels without committing and applies only explicit selection", () => {
    const s = make(),
      id = s.detections[0].id;
    expect(availableTextAgeBands(s, id, "standard")).toEqual([
      { width: 5, label: "45–49 años" },
      { width: 10, label: "40–49 años" },
      { width: 15, label: "45–59 años" },
      { width: 20, label: "40–59 años" },
    ]);
    expect(canFinalize(s)).toBe(false);
    const next = confirmTextAgeBand(s, s, id, 15, "standard");
    expect(next.decisions[id]).toMatchObject({ status: "modified", replacement: "45–59 años" });
    expect(getFinalText(next)).toBe("45–59 años");
    expect(s.decisions).toEqual({});
    expect(canFinalize(applyDecision(next, id, "pending"))).toBe(false);
  });
  it.each(["strict", "external-ai", "longitudinal-research"] as const)(
    "disallows five years in %s",
    (policy) => {
      const s = make(),
        id = s.detections[0].id;
      expect(availableTextAgeBands(s, id, policy).map((x) => x.width)).toEqual([10, 15, 20]);
      expect(() => confirmTextAgeBand(s, s, id, 5, policy)).toThrow();
    }
  );
  it("preserves top coding for every choice", () => {
    const s = make("97 años"),
      id = s.detections[0].id;
    expect(availableTextAgeBands(s, id, "standard").map((x) => x.label)).toEqual(
      Array(4).fill("90+ años")
    );
  });
  it("refuses stale sessions, unknown widths or policy, decided or ambiguous detections", () => {
    const s = make(),
      id = s.detections[0].id;
    expect(() => confirmTextAgeBand(make(), s, id, 10, "standard")).toThrow();
    expect(() => confirmTextAgeBand(s, s, id, 0, "standard")).toThrow();
    expect(() => confirmTextAgeBand(s, s, id, 10, "unknown")).toThrow();
    const done = applyDecision(s, id, "accepted");
    expect(availableTextAgeBands(done, id, "standard")).toEqual([]);
    expect(() => confirmTextAgeBand(done, done, id, 10, "standard")).toThrow();
    for (const [value, extras] of [
      ["47 años", { lowConfidence: true }],
      ["47 años", { source: "manual" }],
      ["47 años", { requiresReview: false }],
      ["47 años", { type: "SOSPECHOSO" }],
      ["6 meses", { subtype: "meses" }],
      ["47", {}],
      ["47.5 años", {}],
    ] as const) {
      const x = make(value, extras);
      expect(availableTextAgeBands(x, x.detections[0].id, "standard")).toEqual([]);
    }
    const overlap = createReviewSession({
      originalText: "47 años",
      detections: [
        { type: "EDAD", subtype: "anios", start: 0, end: 7, proposed: "40–49 años" },
        { type: "SOSPECHOSO", start: 0, end: 2, proposed: "" },
      ],
    });
    expect(availableTextAgeBands(overlap, overlap.detections[0].id, "standard")).toEqual([]);
  });
});
