import {
  AGE_BAND_WIDTHS,
  ageBandWidthAllowed,
  generalizeCompletedYears,
  parseCompletedYears,
  type AgeBandWidth,
} from "../engine/age-operator";
import { applyDecision, type ReviewSession } from "./review-domain";
import { eligibleNarrativeTreatmentDetection } from "./text-treatment-eligibility.d026";

export function availableTextAgeBands(
  session: ReviewSession,
  id: string,
  policyId: unknown
): readonly { width: AgeBandWidth; label: string }[] {
  const detection = eligibleNarrativeTreatmentDetection(session, id);
  if (!detection || detection.type !== "EDAD" || detection.subtype !== "anios") return [];

  let years: number;
  try {
    years = parseCompletedYears(detection.original);
  } catch {
    return [];
  }
  return AGE_BAND_WIDTHS.filter((width) => ageBandWidthAllowed(width, policyId)).map((width) => ({
    width,
    label: generalizeCompletedYears(years, width),
  }));
}

export function confirmTextAgeBand(
  current: ReviewSession,
  expected: ReviewSession,
  id: string,
  width: unknown,
  policyId: unknown
): ReviewSession {
  const option = availableTextAgeBands(current, id, policyId).find(
    (candidate) => candidate.width === width
  );
  if (current !== expected || !option) throw new Error("Invalid narrative age-band confirmation");
  return applyDecision(current, id, "modified", { replacement: option.label });
}
