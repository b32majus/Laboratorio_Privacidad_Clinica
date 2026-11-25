/** Approved D026 target matrix, separate from the legacy default operators.
 * No action in this module grants an export permission. The E4 activation
 * must reconcile defaults, especially structured external-ai date shifting.
 */
import type { PrivacyPolicyId } from "../domain/job";
export type PurposeClinicalTreatment =
  | "exact-age"
  | "exact-care-date"
  | "age-band"
  | "care-date-month"
  | "care-date-shift"
  | "preserve-clinical";
const STANDARD = Object.freeze([
  "exact-age",
  "exact-care-date",
  "age-band",
  "care-date-month",
  "preserve-clinical",
] as const);
const RESTRICTED = Object.freeze(["age-band", "care-date-month", "preserve-clinical"] as const);
const EXTERNAL_AI = Object.freeze(["exact-age", ...RESTRICTED] as const);
const LONGITUDINAL = Object.freeze(["age-band", "care-date-shift", "preserve-clinical"] as const);
export function purposeTreatmentAllowed(
  policy: unknown,
  treatment: PurposeClinicalTreatment
): boolean {
  const allowed: readonly PurposeClinicalTreatment[] =
    policy === "standard"
      ? STANDARD
      : policy === "external-ai"
        ? EXTERNAL_AI
        : policy === "strict"
          ? RESTRICTED
          : policy === "longitudinal-research"
            ? LONGITUDINAL
            : [];
  return allowed.includes(treatment);
}
export function targetCareDateTreatment(
  policy: PrivacyPolicyId
): "care-date-month" | "care-date-shift" {
  if (policy === "longitudinal-research") return "care-date-shift";
  if (policy === "standard" || policy === "strict" || policy === "external-ai")
    return "care-date-month";
  throw new Error("Unknown purpose policy.");
}
