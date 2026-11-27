import { it, expect } from "vitest";
import {
  createReviewSession,
  applyDecision,
  addManualDetection,
  getFinalText,
  getPreview,
  withNarrativeVisitNumbering,
} from "./review-domain";
import { getVisitHeadingPlan } from "../../../js/domain/review-session.js";
import { buildSafeOutput } from "../output/safe-output";
import { buildConfidentialAudit } from "../output/confidential-audit";
import { assessTextResidualRisk } from "../privacy-gate/residual-risk.d026";
const source =
  "Visita:\nDNI 12345670A. Asma.\nConsulta de seguimiento:\nMejoría. Prueba 2024-06-12.";
it("numbering is explicit, reversible, anchored to source and independent of privacy decisions", () => {
  const raw = createReviewSession({
    originalText: source,
    detections: [{ type: "IDENTIFICADOR", subtype: "dni", start: 12, end: 21, proposed: "" }],
  });
  expect(getVisitHeadingPlan(raw)).toHaveLength(2);
  expect(getPreview(raw)).toBe(source);
  const enabled = withNarrativeVisitNumbering(raw, true);
  expect(enabled.detections).toBe(raw.detections);
  expect(enabled.decisions).toBe(raw.decisions);
  expect(() => getFinalText(enabled)).toThrow();
  const reviewed = applyDecision(enabled, enabled.detections[0].id, "accepted");
  expect(getFinalText(reviewed)).toBe(
    "Visita 1:\nDNI . Asma.\nConsulta de seguimiento (Visita 2):\nMejoría. Prueba 2024-06-12."
  );
  expect(buildSafeOutput(reviewed).text).toBe(getFinalText(reviewed));
  expect(buildConfidentialAudit(reviewed).visitHeadingCount).toBe(2);
  expect(
    assessTextResidualRisk(reviewed, "standard").findings.some(
      (f) => f.code === "direct-original-retained"
    )
  ).toBe(false);
  const disabled = withNarrativeVisitNumbering(reviewed, false);
  expect(disabled.decisions).toBe(reviewed.decisions);
  expect(buildConfidentialAudit(disabled).visitHeadingCount).toBeUndefined();
  expect(getFinalText(disabled)).not.toContain("Visita 1");
});
it("refuses ambiguity, existing numbering, ordinary dates and overlapping reviewed spans", () => {
  for (const text of [
    "Fecha 2024-01-02. Prueba 2024-03-12.",
    "Visita 1:\nAsma.\nVisita:\nMejoría.",
    "Visita:\nAsma.",
  ]) {
    const s = createReviewSession({ originalText: text, detections: [] });
    expect(getVisitHeadingPlan(s)).toHaveLength(0);
    expect(withNarrativeVisitNumbering(s, true)).toBe(s);
  }
  const plain = createReviewSession({
    originalText: "Visita:\nAsma.\nVisita:\nMejoría.",
    detections: [],
  });
  const enabled = withNarrativeVisitNumbering(plain, true);
  const changed = addManualDetection(enabled, { start: 0, end: 6, type: "IDENTIFICADOR" });
  expect(getVisitHeadingPlan(changed)).toHaveLength(0);
  expect(getPreview(changed)).toBe(plain.originalText);
  expect(buildConfidentialAudit(changed).visitHeadingCount).toBeUndefined();
});

it("recognizes explicit labels in flattened digital PDF text, but not ordinary mentions of visits", () => {
  const flat = createReviewSession({
    originalText: "Historia. Visita: Asma. Visita: Mejoría.",
    detections: [],
  });
  expect(getFinalText(withNarrativeVisitNumbering(flat, true))).toBe(
    "Historia. Visita 1: Asma. Visita 2: Mejoría."
  );
  const prose = createReviewSession({
    originalText: "Se realizó una visita: mejoría y otra visita: control.",
    detections: [],
  });
  expect(getVisitHeadingPlan(prose)).toHaveLength(0);
});
