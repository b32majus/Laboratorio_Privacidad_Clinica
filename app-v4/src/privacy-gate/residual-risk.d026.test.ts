import { describe, it, expect } from "vitest";
import { createReviewSession, applyDecision, addManualDetection } from "../review/review-domain";
import { buildSafeOutput } from "../output/safe-output";
import { createStructuredConfiguration } from "../structured/configuration";
import { buildStructuredTransformPlan } from "../structured/transform-plan";
import { prepareStructuredOutput } from "../structured/transformed-dataset";
import { assessTextResidualRisk, assessStructuredResidualRisk } from "./residual-risk.d026";
import { hasDirectSignal } from "../structured/direct-signal.d026";
const name = "Persona Ficticia";
const text = "Paciente: " + name + ". Control estable.";
const make = () =>
  createReviewSession({
    originalText: text,
    detections: [
      {
        type: "NOMBRE",
        subtype: "paciente",
        start: 10,
        end: 10 + name.length,
        proposed: "PAC_001",
      },
    ],
  });
const codes = (r: ReturnType<typeof assessTextResidualRisk>) =>
  r.findings.filter((f) => f.severity === "blocker").map((f) => f.code);
describe("D026 E3a residual evidence on canonical Safe output", () => {
  it("separates pending, direct original retained, and transformed output; no values in reports", () => {
    const pending = make(),
      id = pending.detections[0].id;
    expect(codes(assessTextResidualRisk(pending, "standard"))).toContain("review-pending");
    for (const s of [
      applyDecision(pending, id, "restored"),
      applyDecision(pending, id, "modified", { replacement: "PAC_002, " + name }),
    ]) {
      const r = assessTextResidualRisk(s, "standard");
      expect(codes(r)).toContain("direct-original-retained");
      expect(r.checksPassed).toBe(false);
      expect(JSON.stringify(r)).not.toContain(name);
    }
    const done = applyDecision(pending, id, "accepted");
    const r = assessTextResidualRisk(done, "standard", buildSafeOutput(done));
    expect(r.checksPassed).toBe(true);
    expect(r.findings.some((f) => f.severity === "limitation")).toBe(true);
    expect(
      codes(assessTextResidualRisk(done, "standard", { kind: "safe-output", text: "otra salida" }))
    ).toContain("invalid-artifact");
  });
  it("detects a contact or labelled NHC reintroduced by a modification", () => {
    const s = make(),
      id = s.detections[0].id;
    for (const replacement of [
      "persona@example.invalid",
      "NHC: 98765432",
      "12345678Z",
      "612345678",
    ]) {
      const r = assessTextResidualRisk(
        applyDecision(s, id, "modified", { replacement }),
        "standard"
      );
      expect(codes(r)).toContain("direct-signal");
      expect(JSON.stringify(r)).not.toContain(replacement);
    }
  });
  it("does not accept a low-confidence restoration as adjudication; exact age is incompatible outside Standard", () => {
    const s = createReviewSession({
      originalText: "Edad: 45 años",
      detections: [
        {
          type: "EDAD",
          subtype: "anios",
          start: 6,
          end: 13,
          proposed: "40-49 años",
          lowConfidence: true,
          requiresReview: true,
        },
      ],
    });
    const restored = applyDecision(s, s.detections[0].id, "restored");
    expect(codes(assessTextResidualRisk(restored, "standard"))).toContain(
      "unresolved-false-positive"
    );
    expect(codes(assessTextResidualRisk(restored, "strict"))).toContain(
      "exact-age-date-incompatible"
    );
  });
  it("scans every actual output cell including last row, headers, formulas, and correspondence contamination", () => {
    const configuration = createStructuredConfiguration(
      {
        headers: ["NHC", "Diagnostico"],
        rows: [
          ["SINT-0001", "Asma"],
          ["SINT-0002", "Fractura"],
        ],
      },
      { selectedPatientIdColumn: "NHC" }
    );
    const plan = buildStructuredTransformPlan(configuration, {
      policyId: "standard",
      jobSeed: "synthetic",
    });
    const prep = prepareStructuredOutput(configuration, plan);
    if (prep.status !== "ready") throw Error("fixture");
    const safe = prep.output.safe,
      r = assessStructuredResidualRisk(configuration, plan, safe);
    expect(r.coverage).toEqual({ unit: "cells", total: 6, inspected: 6, complete: true });
    expect(r.checksPassed).toBe(true);
    expect(r.findings.some((f) => f.code === "clinical-values-retained")).toBe(true);
    for (const [value, code] of [
      ["SINT-0002", "direct-original-retained"],
      ["persona@example.invalid", "direct-signal"],
      ["=1+1", "formula-like-cell"],
    ]) {
      const altered = { ...safe, rows: [safe.rows[0], ["PAC_002", value]] };
      const x = assessStructuredResidualRisk(configuration, plan, altered);
      expect(codes(x)).toContain(code);
      expect(JSON.stringify(x)).not.toContain(value);
    }
    expect(
      codes(
        assessStructuredResidualRisk(configuration, plan, {
          ...safe,
          correspondence: prep.output.confidential,
        } as typeof safe)
      )
    ).toContain("invalid-artifact");
    expect(
      codes(assessStructuredResidualRisk(configuration, plan, { ...safe, rows: [["PAC_001"]] }))
    ).toContain("invalid-artifact");
  });
  it("does not equate a free edit retaining an exact age with explicit purpose authority", () => {
    const s = createReviewSession({
      originalText: "Edad: 45 años",
      detections: [{ type: "EDAD", subtype: "anios", start: 6, end: 13, proposed: "40-49 años" }],
    });
    const edited = applyDecision(s, s.detections[0].id, "modified", { replacement: "45 años" });
    expect(codes(assessTextResidualRisk(edited, "standard"))).toContain(
      "exact-age-date-unconfirmed"
    );
    expect(codes(assessTextResidualRisk(edited, "external-ai"))).toContain(
      "exact-age-date-unconfirmed"
    );
  });
  it("fails closed if text exceeds the scan budget", () => {
    const s = createReviewSession({ originalText: "a".repeat(1_000_001), detections: [] });
    const r = assessTextResidualRisk(s, "standard");
    expect(r.coverage.complete).toBe(false);
    expect(codes(r)).toContain("coverage-incomplete");
  });
});

it.each(["standard", "external-ai", "strict", "longitudinal-research"] as const)(
  "F-016 identifies an unverified exact value introduced by an unrelated edit (%s)",
  (policy) => {
    const session = createReviewSession({
      originalText: "Centro Aurora",
      detections: [
        { type: "UBICACION", subtype: "hospital", start: 0, end: 13, proposed: "Centro A" },
      ],
    });
    const edited = applyDecision(session, session.detections[0].id, "modified", {
      replacement: "01/03/2024",
    });
    const risk = assessTextResidualRisk(edited, policy);
    expect(risk.checksPassed).toBe(false);
    expect(codes(risk)).toContain("exact-precision-in-other-edit");
    expect(codes(risk)).not.toContain("exact-age-date-unconfirmed");
    expect(codes(risk)).not.toContain("exact-age-date-incompatible");
  }
);

// T3: a document label plus the removal marker is not a person's name.
it("distinguishes the exact document-removal label from names and surviving identifiers", () => {
  const inspect = (originalText: string) =>
    codes(
      assessTextResidualRisk(createReviewSession({ originalText, detections: [] }), "standard")
    );
  expect(inspect("Documento del paciente: DNI XXX. Diagnóstico: asma.")).not.toContain(
    "direct-signal"
  );
  for (const label of ["NIE", "PASAPORTE"]) {
    expect(inspect(`Documento del paciente: ${label} XXX. Diagnóstico: asma.`)).not.toContain(
      "direct-signal"
    );
  }
  for (const text of [
    "Documento del paciente: NIE X1234567L.",
    "Paciente: NIE XXX.",
    "Documento del paciente: NIE XXX García.",
    "Documento del paciente: DNI 12345678Z.",
    "Documento del paciente: DNI XXX. Paciente: Carmen Sánchez.",
    "Paciente: DNI XXX.",
    "Documento del paciente: DNI XXX. Teléfono 612345678.",
    "Documento del paciente: DNI XXX García.",
  ])
    expect(inspect(text)).toContain("direct-signal");
});

it("H1: accepts both document masks after manual label removal, without allowing other direct signals", () => {
  const prefix = "Documento del paciente: ";
  const input = createReviewSession({
    originalText: prefix + "DNI 12345670A. Control.",
    detections: [
      { type: "IDENTIFICADOR", start: prefix.length + 4, end: prefix.length + 13, proposed: "XXX" },
    ],
  });
  const reviewed = applyDecision(input, input.detections[0].id, "accepted");
  const marked = addManualDetection(reviewed, {
    start: prefix.length,
    end: prefix.length + 3,
    type: "Documento",
  });
  const label = marked.detections.find((d) => d.source === "manual")!;
  const removed = applyDecision(marked, label.id, "modified", { replacement: "XXX" });
  expect(buildSafeOutput(removed).text).toBe(prefix + "XXX XXX. Control.");
  expect(assessTextResidualRisk(removed, "standard").checksPassed).toBe(true);
  expect(hasDirectSignal(prefix + "XXX XXX.")).toBe(true);
  for (const originalText of [
    "Paciente: XXX XXX.",
    "Nombre: XXX XXX.",
    prefix + "XXX García.",
    prefix + "XXX XXX García.",
    prefix + "XXX XXX. Paciente: Carmen Sánchez.",
    prefix + "XXX XXX. DNI 12345678Z.",
    prefix + "XXX XXX. Teléfono 612345678.",
    prefix + "XXX XXX. correo@example.com.",
  ]) {
    expect(
      codes(
        assessTextResidualRisk(createReviewSession({ originalText, detections: [] }), "standard")
      )
    ).toContain("direct-signal");
  }
  const retained = applyDecision(removed, input.detections[0].id, "restored");
  expect(codes(assessTextResidualRisk(retained, "standard"))).toContain("direct-original-retained");
});
