/** Explicit exact clinical treatment, not a generic restored decision.
 * The receipt is bound to the actual immutable decision object. Other
 * decisions preserve its identity; reset/replacement cannot recreate it.
 */
import { parseCompletedYears } from "../engine/age-operator";
import { classifyObservationDateRole, dateRoleContextWindow } from "../engine/date-operator";
import { parseStructuredDateCell } from "../structured/date-age";
import { purposeTreatmentAllowed } from "../privacy-gate/purpose-policy.d026";
import {
  applyDecision,
  type ReviewSession,
  type ReviewDecision,
  type ReviewDetection,
} from "./review-domain";
import { eligibleNarrativeTreatmentDetection } from "./text-treatment-eligibility.d026";
export type ExactClinicalTreatment = "exact-age" | "exact-care-date";
type Receipt = {
  readonly sessionId: string;
  readonly originalText: string;
  readonly detection: ReviewDetection;
  readonly treatment: ExactClinicalTreatment;
  readonly policy: unknown;
};
const receipts = new WeakMap<ReviewDecision, Receipt>();
function recognized(d: ReviewDetection, s: ReviewSession): ExactClinicalTreatment | null {
  if (d.type === "EDAD" && d.subtype === "anios") {
    try {
      const prefix = s.originalText.slice(Math.max(0, d.start - 64), d.start);
      const suffix = s.originalText.slice(d.end, d.end + 40);
      if (
        parseCompletedYears(d.original) <= 130 &&
        (/(?:^|[^\p{L}\p{N}])(?:edad(?:\s+de)?|(?:paciente|varón|mujer|hombre|niña|niño)\s+de)\s*:?\s*$/iu.test(
          prefix
        ) ||
          (/(?:^|[^\p{L}\p{N}])(?:paciente(?:[ \t]*:?[ \t]+(?:\p{L}\p{M}*\.[ \t]*){1,3}\p{L}\p{M}*\.)?[ \t]*,[ \t]*(?:(?:varón|mujer|hombre|niña|niño)[ \t]*,[ \t]*)?|(?:varón|mujer|hombre|niña|niño)[ \t]*,[ \t]*)$/iu.test(
            prefix
          ) &&
            /^[ \t]*(?:de[ \t]+edad(?=[ \t]*(?:$|[,.;:\r\n]))|\.(?![\p{L}\p{N}])|$)/iu.test(
              suffix
            ))) &&
        !/^\s+de\s+(?:evolución|duración|tratamiento|seguimiento|enfermedad|diagnóstico|experiencia)/iu.test(
          suffix
        )
      )
        return "exact-age";
    } catch {
      /* not a completed-year age */
    }
  }
  if (
    d.type === "FECHA" &&
    d.subtype === "fecha_completa" &&
    parseStructuredDateCell(d.original).kind === "parsed"
  ) {
    if (classifyObservationDateRole(s.originalText, d.start, d.end) !== "unknown") return null;
    const context = dateRoleContextWindow(s.originalText, d.start, d.end);
    // Require a positive, immediately preceding care-event label, not merely
    // absence of birth cues. Any competing date in the clause is unresolved.
    const prefix = s.originalText.slice(Math.max(0, d.start - 64), d.start);
    if (
      !/(?:^|[^\p{L}\p{N}])(?:fecha de (?:la )?(?:visita|consulta|revisión)|(?:visita|consulta|revisión)(?:\s+(?:el|del))?)\s*:?\s*$/iu.test(
        prefix
      )
    )
      return null;
    if ((context.match(/\b\d{1,4}[-/]\d{1,2}[-/]\d{1,4}\b/g) ?? []).length !== 1) return null;
    return "exact-care-date";
  }
  return null;
}
export function availableExactTextTreatment(
  session: ReviewSession,
  id: string,
  policy: unknown
): ExactClinicalTreatment | null {
  const d = eligibleNarrativeTreatmentDetection(session, id);
  if (!d) return null;
  const action = recognized(d, session);
  return action !== null && purposeTreatmentAllowed(policy, action) ? action : null;
}
export function confirmExactTextTreatment(
  current: ReviewSession,
  expected: ReviewSession,
  id: string,
  treatment: ExactClinicalTreatment,
  policy: unknown
): ReviewSession {
  if (current !== expected || availableExactTextTreatment(current, id, policy) !== treatment)
    throw new Error("Invalid exact clinical treatment confirmation.");
  const detection = current.detections.find((d) => d.id === id)!;
  const next = applyDecision(current, id, "modified", { replacement: detection.original });
  receipts.set(
    next.decisions[id],
    Object.freeze({
      sessionId: current.sessionId,
      originalText: current.originalText,
      detection,
      treatment,
      policy,
    })
  );
  return next;
}
export function confirmedExactTextTreatment(
  session: ReviewSession,
  id: string,
  policy: unknown
): ExactClinicalTreatment | null {
  const decision = session.decisions[id],
    d = session.detections.find((x) => x.id === id);
  if (!decision || !d) return null;
  const r = receipts.get(decision);
  if (
    !r ||
    r.sessionId !== session.sessionId ||
    r.policy !== policy ||
    r.originalText !== session.originalText ||
    r.detection !== d ||
    decision.status !== "modified" ||
    decision.replacement !== d.original ||
    recognized(d, session) !== r.treatment ||
    !purposeTreatmentAllowed(policy, r.treatment) ||
    session.detections.some(
      (other) => other.id !== id && other.start < d.end && d.start < other.end
    )
  )
    return null;
  return r.treatment;
}
/** E3 staging lock: even a receipt from a different policy must not export. */
export function hasStagedExactTextTreatment(session: ReviewSession): boolean {
  return Object.values(session.decisions).some((decision) => receipts.has(decision));
}
