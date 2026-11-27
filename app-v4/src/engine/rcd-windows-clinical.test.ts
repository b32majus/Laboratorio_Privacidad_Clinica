import { describe, expect, it } from "vitest";
import { createRegistryEngine } from "./registry-engine";
import { createDateShiftState } from "./date-shift";
import { createReviewSessionFromProcessor } from "../../../js/domain/from-processor.js";
import {
  applyDecision,
  createReviewSession,
  getPendingDetections,
  type ReviewSession,
} from "../review/review-domain";
import { buildSafeOutput } from "../output/safe-output";
import {
  assessTextResidualRisk,
  assessNarrativeCollectionOriginals,
} from "../privacy-gate/residual-risk.d026";
import {
  availableExactTextTreatment,
  confirmExactTextTreatment,
  confirmedExactTextTreatment,
} from "../review/text-exact-clinical.d026";
const policies = ["standard", "external-ai", "strict", "longitudinal-research"] as const;
type Policy = (typeof policies)[number];
function review(text: string, policyId: Policy) {
  const { result } = createRegistryEngine().process({
    text,
    policyId,
    context: {
      mode: "fresh",
      ...(policyId === "longitudinal-research"
        ? { options: { dateShift: createDateShiftState("rcd-win-synthetic") } }
        : {}),
    },
  });
  return createReviewSessionFromProcessor(result) as ReviewSession;
}
const clinical =
  "Diagnóstico: asma bronquial. Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL.";
const t524 = "Paciente J. R. M., varón, 54 años. Atendido por Dra. M. R.\n" + clinical;
describe.each(policies)("Windows T524 %s", (policy) => {
  it("detects labelled initials as independently reviewed identifiers, protects and preserves clinical facts", () => {
    let s = review(t524, policy);
    for (const marker of ["J. R. M.", "M. R."]) {
      const d = s.detections.find((d) => d.original === marker);
      expect(d).toMatchObject({
        type: "IDENTIFICADOR",
        requiresReview: true,
        subtype: "iniciales_identificativas",
      });
    }
    const age = s.detections.find((d) => d.type === "EDAD")!;
    expect(availableExactTextTreatment(s, age.id, policy)).toBe(
      policy === "standard" || policy === "external-ai" ? "exact-age" : null
    );
    for (const d of getPendingDetections(s)) {
      if (d.id === age.id && (policy === "standard" || policy === "external-ai"))
        s = confirmExactTextTreatment(s, s, d.id, "exact-age", policy);
      else s = applyDecision(s, d.id, "accepted");
    }
    const safe = buildSafeOutput(s);
    expect(safe.text).not.toContain("J. R. M.");
    expect(safe.text).not.toContain("M. R.");
    expect(safe.text).toContain(clinical);
    expect(safe.text).toContain(
      policy === "standard" || policy === "external-ai" ? "54 años" : "50–59 años"
    );
    expect(assessTextResidualRisk(s, policy, safe).checksPassed).toBe(true);
  });
  it.each([
    "Paciente J. R. M., estable.",
    "Paciente: J.R.M.",
    "Paciente:J.R.M. Estable.",
    "(Paciente J. R. M.) Sin fiebre.",
    "Conforme Dra. M. R.)",
    "Nombre: J.R.M./Control estable.",
    "Paciente: T. A. normal.",
    "Paciente T. A. 24/05 (fecha de alta).",
    "Paciente T.A. 12/11.",
    "Paciente T. A. 31/12.",
    "Paciente T. A. 24/05 mmHg.",
    "Paciente T. A. 120/80/2026.",
    "Paciente T. A. 80/120.",
    "Paciente (J. R. M.)",
    "Paciente — J. R. M. —",
    "Paciente «J. R. M.»",
    "Paciente [J. R. M.]",
    "Paciente/J. R. M./",
    "Paciente: (J. R. M.)",
    "Paciente «Á. B.»",
    "Paciente – J.R.M. –",
    "Paciente {J. R. M.}",
    'Paciente "J. R. M."',
    "Nombre: «J.R.M.»",
    "Dra. (M.R.)",
    "Profesional: [A.B.]",
    "Paciente T. A. normal.",
    "Paciente T.A. 120/80 mmHg.",
    "Paciente T. A. 120/80.",
    "Paciente T. A. 90/60 mmHg.",
    "Nombre: Á. B.",
    "Dra. M. R.\nControl estable.",
    "Dr. X.Y.",
    "Profesional: A. B.",
  ])("blocks missed labelled initials independently: %s", (text) => {
    const s = createReviewSession({ originalText: text, detections: [] });
    expect(assessTextResidualRisk(s, policy, buildSafeOutput(s)).findings).toContainEqual(
      expect.objectContaining({ code: "direct-signal", severity: "blocker" })
    );
    const detected = review(text, policy);
    expect(detected.detections.some((d) => d.subtype === "iniciales_identificativas")).toBe(true);
  });
  it.each([
    "A. P.: antecedentes personales. Sin fiebre.",
    "Paciente con A. P. de asma.",
    "Diagnóstico: E.P.O.C. Control estable.",
    "Hb 12,4 g/dL. T. A. normal.",
    "Paciente con EPOC. No suspender.",
    "Paciente con T. A. normal.",
    "T.A. 120/80 mmHg.",
    "Paciente. T. A. normal.",
    "Paciente con T. A. 90/60 mmHg.",
  ])("does not treat clinical abbreviations as identities: %s", (text) => {
    const s = review(text, policy);
    expect(s.detections.some((d) => d.subtype === "iniciales_identificativas")).toBe(false);
    if (text.includes("T. A.") || text.includes("T.A.")) {
      const decided = getPendingDetections(s).reduce(
        (current, d) => applyDecision(current, d.id, "accepted"),
        s
      );
      expect(buildSafeOutput(decided).text).toBe(text);
      expect(assessTextResidualRisk(decided, policy).checksPassed).toBe(true);
    }
    const empty = createReviewSession({ originalText: text, detections: [] });
    expect(
      assessTextResidualRisk(empty, policy, buildSafeOutput(empty)).findings.some(
        (f) => f.code === "direct-signal"
      )
    ).toBe(false);
  });
  it.each(["Paciente T. A. 120/80 mmHg. Sin fiebre.", "Paciente T.A. normal."])(
    "requires individual review, permits expansion rather than retaining ambiguous initials: %s",
    (text) => {
      const initial = review(text, policy);
      const d = initial.detections.find((hit) => hit.subtype === "iniciales_identificativas")!;
      expect(d).toMatchObject({ requiresReview: true, type: "IDENTIFICADOR" });
      expect(assessTextResidualRisk(initial, policy).checksPassed).toBe(false);
      const restored = applyDecision(initial, d.id, "restored");
      expect(assessTextResidualRisk(restored, policy).checksPassed).toBe(false);
      const edited = applyDecision(initial, d.id, "modified", { replacement: "tensión arterial" });
      expect(buildSafeOutput(edited).text).toBe(text.replace(d.original, "tensión arterial"));
      expect(assessTextResidualRisk(edited, policy).checksPassed).toBe(true);
      const removed = applyDecision(initial, d.id, "accepted");
      expect(buildSafeOutput(removed).text).toBe(text.replace(d.original, ""));
      expect(assessTextResidualRisk(removed, policy).checksPassed).toBe(true);
      expect(
        assessTextResidualRisk(applyDecision(edited, d.id, "pending"), policy).checksPassed
      ).toBe(false);
    }
  );
  it("distinguishes a separate untouched blood-pressure occurrence from labelled initials", () => {
    const source = "Paciente T.A. 120/80 mmHg. En el control, T.A. 118/76 mmHg.";
    const s = review(source, policy);
    const d = s.detections.find((hit) => hit.subtype === "iniciales_identificativas")!;
    expect(s.detections.filter((hit) => hit.subtype === "iniciales_identificativas")).toHaveLength(
      1
    );
    for (const next of [
      applyDecision(s, d.id, "modified", { replacement: "tensión arterial" }),
      applyDecision(s, d.id, "accepted"),
    ]) {
      const safe = buildSafeOutput(next);
      expect(safe.text).toContain("En el control, T.A. 118/76 mmHg.");
      expect(assessTextResidualRisk(next, policy, safe).checksPassed).toBe(true);
      expect(assessNarrativeCollectionOriginals([next], policy)).toEqual({
        complete: true,
        blocked: [],
      });
    }
    expect(assessTextResidualRisk(applyDecision(s, d.id, "restored"), policy).checksPassed).toBe(
      false
    );
    expect(
      assessTextResidualRisk(
        applyDecision(s, d.id, "modified", {
          replacement: "tensión arterial. En el control, T.A. 118/76 mmHg.",
        }),
        policy
      ).checksPassed
    ).toBe(false);
    const ambiguous = review("Paciente T.A. 120/80 mmHg. Referencia T.A.", policy);
    const a = ambiguous.detections.find((hit) => hit.subtype === "iniciales_identificativas")!;
    expect(
      assessTextResidualRisk(applyDecision(ambiguous, a.id, "accepted"), policy).checksPassed
    ).toBe(false);
    const other = createReviewSession({ originalText: "T.A. 118/76 mmHg.", detections: [] });
    const done = applyDecision(s, d.id, "accepted");
    expect(assessNarrativeCollectionOriginals([done, other], policy).blocked).toContain(1);
  });
  it("requires the entire clinical clause including its right boundary to survive edits", () => {
    const source = "Paciente T.A. 120/80 mmHg. En el control, T.A. normal.";
    const original = review(source, policy);
    const first = original.detections.find((d) => d.subtype === "iniciales_identificativas")!;
    const expanded = applyDecision(original, first.id, "modified", {
      replacement: "tensión arterial",
    });
    expect(assessTextResidualRisk(expanded, policy).checksPassed).toBe(true);
    expect(assessNarrativeCollectionOriginals([expanded], policy)).toEqual({
      complete: true,
      blocked: [],
    });
    const marked = createReviewSession({
      originalText: source,
      detections: [
        {
          type: first.type,
          subtype: first.subtype,
          source: "engine",
          start: first.start,
          end: first.end,
          proposed: "",
          requiresReview: true,
        },
        {
          type: "IDENTIFICADOR",
          source: "manual",
          start: source.length - 1,
          end: source.length,
          proposed: "",
          requiresReview: true,
        },
      ],
    });
    const resolved = applyDecision(marked, marked.detections[0].id, "modified", {
      replacement: "tensión arterial",
    });
    const edited = applyDecision(resolved, marked.detections[1].id, "modified", {
      replacement: "mente llega temprano.",
    });
    expect(buildSafeOutput(edited).text).toBe(
      "Paciente tensión arterial 120/80 mmHg. En el control, T.A. normalmente llega temprano."
    );
    expect(assessTextResidualRisk(edited, policy).checksPassed).toBe(false);
    expect(assessNarrativeCollectionOriginals([edited], policy).blocked).toContain(0);
  });
});
describe("Bounded narrative exact age", () => {
  it.each(["Paciente, ", "Varón, ", "Paciente J. R. M., varón, ", "Paciente: J.R.M., mujer, "])(
    "offers only explicit receipt for %s",
    (prefix) => {
      const text = prefix + "47 años.";
      const s = createReviewSession({
        originalText: text,
        detections: [
          {
            type: "EDAD",
            subtype: "anios",
            start: prefix.length,
            end: prefix.length + 7,
            proposed: "40–49 años",
          },
        ],
      });
      const id = s.detections[0].id;
      expect(availableExactTextTreatment(s, id, "standard")).toBe("exact-age");
      const next = confirmExactTextTreatment(s, s, id, "exact-age", "standard");
      expect(confirmedExactTextTreatment(next, id, "standard")).toBe("exact-age");
      expect(confirmedExactTextTreatment(next, id, "external-ai")).toBeNull();
      expect(
        confirmedExactTextTreatment(applyDecision(next, id, "pending"), id, "standard")
      ).toBeNull();
    }
  );
  it.each([
    "Tratamiento de 47 años.",
    "Paciente, 47 años de evolución.",
    "Paciente, 47 años de tratamiento.",
    "Paciente, 47 años de tabaquismo.",
    "Varón, 47 años fumando.",
    "Paciente, 3 años, duración del seguimiento.",
    "Paciente J. R. M., varón, 3 años\nde abstinencia alcohólica.",
    "Antecedentes: 47 años.",
    "Paciente, 999 años.",
    "Paciente, 3 años" + " ".repeat(40) + "de abstinencia alcohólica.",
    "Paciente, 3 años" + " ".repeat(128) + "de abstinencia alcohólica.",
    "Paciente, 3 años" + "\t".repeat(128) + "de tratamiento.",
    "Paciente, 3 años... de abstinencia alcohólica.",
    "Paciente, 3 años… de abstinencia alcohólica.",
    "Paciente, 3 años. de abstinencia alcohólica.",
    "Paciente, 3 años. De abstinencia alcohólica.",
    "Paciente de 3 años" + " ".repeat(128) + "de abstinencia alcohólica.",
    "Edad: 3 años" + " ".repeat(128) + "de tratamiento.",
    "Paciente de 3 años," + " ".repeat(128) + "de tratamiento.",
  ])("does not authorize ambiguous duration or invalid age %s", (text) => {
    const value = text.match(/\d+ años/)![0],
      start = text.indexOf(value);
    const s = createReviewSession({
      originalText: text,
      detections: [
        {
          type: "EDAD",
          subtype: "anios",
          start,
          end: start + value.length,
          proposed: "40–49 años",
        },
      ],
    });
    for (const policy of policies) {
      expect(availableExactTextTreatment(s, s.detections[0].id, policy)).toBeNull();
    }
  });
});
