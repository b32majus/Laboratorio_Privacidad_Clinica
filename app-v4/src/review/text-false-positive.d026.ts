/** Deliberately narrow false-positive adjudication. A reviewer must
 * independently establish that the selected low-confidence name-like span
 * is a clinical/non-person term. No direct identifier pattern is waived.
 * Receipts are bound to one detection, policy and immutable decision. */
import {
  applyDecision,
  type ReviewSession,
  type ReviewDecision,
  type ReviewDetection,
} from "./review-domain";
import type { PrivacyPolicyId } from "../domain/job";
type Receipt = {
  readonly sessionId: string;
  readonly originalText: string;
  readonly detection: ReviewDetection;
  readonly policyId: PrivacyPolicyId;
};
const receipts = new WeakMap<ReviewDecision, Receipt>();
const normalize = (s: string) =>
  s.normalize("NFKC").toLocaleLowerCase("es-ES").replace(/\s+/gu, " ").trim();
function unique(text: string, value: string): boolean {
  const at = text.indexOf(value);
  return at !== -1 && text.indexOf(value, at + 1) === -1;
}
function eligible(
  s: ReviewSession,
  id: string,
  policy: PrivacyPolicyId
): ReviewDetection | undefined {
  if (policy !== "standard") return undefined;
  const d = s.detections.find((d) => d.id === id);
  if (
    !d ||
    d.source !== "engine" ||
    d.lowConfidence !== true ||
    d.type !== "NOMBRE" ||
    !d.requiresReview ||
    d.original !== s.originalText.slice(d.start, d.end) ||
    !/^\p{L}[\p{L} -]{2,79}$/u.test(d.original) ||
    !unique(normalize(s.originalText), normalize(d.original)) ||
    s.detections.some((other) => other.id !== id && other.start < d.end && d.start < other.end)
  )
    return undefined;
  // Positive non-person context, not simply the absence of a name label.
  const prefix = s.originalText.slice(Math.max(0, d.start - 80), d.start);
  if (
    !/(?:^|[^\p{L}\p{N}])(?:diagnóstico|tratamiento|medicación|procedimiento|técnica|prueba)\s*:\s*$/iu.test(
      prefix
    )
  )
    return undefined;
  return d;
}
export function canAdjudicateTextFalsePositive(
  s: ReviewSession,
  id: string,
  policy: PrivacyPolicyId
): boolean {
  return !!eligible(s, id, policy) && !s.decisions[id];
}
export function adjudicateTextFalsePositive(
  current: ReviewSession,
  expected: ReviewSession,
  id: string,
  policy: PrivacyPolicyId,
  reason: string
): ReviewSession {
  if (
    current !== expected ||
    !canAdjudicateTextFalsePositive(current, id, policy) ||
    reason.trim().length < 12 ||
    reason.trim().length > 500
  )
    throw new Error(
      "False-positive adjudication requires a current, eligible finding and contextual reason."
    );
  const d = eligible(current, id, policy)!;
  const next = applyDecision(current, id, "restored", { note: reason.trim() });
  receipts.set(
    next.decisions[id],
    Object.freeze({
      sessionId: current.sessionId,
      originalText: current.originalText,
      detection: d,
      policyId: policy,
    })
  );
  return next;
}
export function isAdjudicatedTextFalsePositive(
  s: ReviewSession,
  id: string,
  policy: PrivacyPolicyId,
  finalText: string
): boolean {
  const decision = s.decisions[id],
    d = eligible(s, id, policy);
  if (!decision || !d || decision.status !== "restored") return false;
  const r = receipts.get(decision);
  return (
    !!r &&
    r.sessionId === s.sessionId &&
    r.originalText === s.originalText &&
    r.detection === d &&
    r.policyId === policy &&
    unique(normalize(finalText), normalize(d.original))
  );
}
