import { it, expect } from "vitest";
import {
  createReviewSession,
  applyDecision,
  getFinalText,
  getPreview,
  withNarrativeDeletionMarker,
} from "./review-domain";
import { buildConfidentialAudit } from "../output/confidential-audit";
import { buildSafeOutput } from "../output/safe-output";
it("marks only explicitly deleted spans, keeps canonical decisions and can switch back", () => {
  const raw = createReviewSession({
    originalText: "DNI 12345670A. Asma.",
    detections: [{ type: "IDENTIFICADOR", subtype: "dni", start: 4, end: 13, proposed: "" }],
  });
  const marked = withNarrativeDeletionMarker(raw, true);
  expect(getPreview(marked)).toBe(raw.originalText);
  const accepted = applyDecision(marked, marked.detections[0].id, "accepted");
  expect(getFinalText(accepted)).toBe("DNI XXX. Asma.");
  expect(buildSafeOutput(accepted).text).toBe(getFinalText(accepted));
  expect(buildConfidentialAudit(accepted).mapping[0]).toMatchObject({
    replacement: "XXX",
    deletionMarked: true,
  });
  const plain = withNarrativeDeletionMarker(accepted, false);
  expect(plain.decisions).toBe(accepted.decisions);
  expect(getFinalText(plain)).toBe("DNI . Asma.");
  expect(getPreview(applyDecision(marked, marked.detections[0].id, "restored"))).toBe(
    raw.originalText
  );
});
