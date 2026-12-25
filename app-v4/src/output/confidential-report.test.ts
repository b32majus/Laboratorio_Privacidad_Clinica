import { it, expect } from "vitest";
import {
  createReviewSession,
  applyDecision,
  withNarrativeDeletionMarker,
} from "../review/review-domain";
import { buildConfidentialAudit } from "./confidential-audit";
import {
  confirmReferenceIdentityPlan,
  previewReferenceIdentityPlan,
} from "../review/text-identity.d026";
import {
  serializeHumanConfidentialAudit,
  buildConfidentialDocxBytes,
  buildConfidentialPdfBytes,
} from "./confidential-report";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
it("reports actual transformations, puts human reference before technical IDs, and builds local representations", async () => {
  const raw = createReviewSession({
    originalText: "NHC: 00442310. DNI 12345670A.",
    detections: [
      { type: "IDENTIFICADOR", subtype: "nhc", start: 5, end: 13, proposed: "" },
      { type: "IDENTIFICADOR", subtype: "dni", start: 19, end: 28, proposed: "" },
    ],
  });
  let s = withNarrativeDeletionMarker(raw, true);
  s = applyDecision(s, s.detections[1].id, "accepted");
  const ids = [s.detections[0].id];
  s = confirmReferenceIdentityPlan(
    s,
    s,
    "nhc",
    ids,
    "standard",
    previewReferenceIdentityPlan(s, "nhc", ids, "standard")
  );
  const a = buildConfidentialAudit(s);
  const txt = serializeHumanConfidentialAudit(a, "standard");
  expect(txt).toContain("PAC_001 | Número de historia clínica (NHC) | 00442310");
  expect(txt).toContain("Eliminado - XXX");
  expect(txt.indexOf("Correspondencias de identidad")).toBeLessThan(txt.indexOf("Anexo técnico"));
  const docx = await JSZip.loadAsync(await buildConfidentialDocxBytes(a, "standard"));
  const doc = await docx.file("word/document.xml")!.async("string");
  expect(doc).toContain("00442310");
  expect(doc).toContain("CONFIDENCIAL");
  expect(doc).toContain("<w:tbl>");
  const pdf = await PDFDocument.load(await buildConfidentialPdfBytes(a, "standard"));
  expect(pdf.getPageCount()).toBeGreaterThan(0);
});

it("escapes literal table delimiters in original values and notes in TXT", () => {
  const originalText = "Pérez | Eliminado - XXX";
  const session = createReviewSession({
    originalText,
    detections: [
      { type: "NOMBRE", subtype: "paciente", start: 0, end: originalText.length, proposed: "" },
    ],
  });
  const decided = applyDecision(session, session.detections[0].id, "modified", {
    replacement: "SUSTITUTO",
    note: "nota | columna falsa\\|dato\nsegunda línea",
  });
  const txt = serializeHumanConfidentialAudit(buildConfidentialAudit(decided));
  expect(txt).toContain("Pérez \\| Eliminado - XXX");
  expect(txt).toContain("nota \\| columna falsa\\\\\\|dato\\nsegunda línea");
});
