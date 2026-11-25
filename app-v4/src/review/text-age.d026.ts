import {
  AGE_BAND_WIDTHS,
  ageBandWidthAllowed,
  generalizeCompletedYears,
  parseCompletedYears,
  type AgeBandWidth,
} from "../engine/age-operator";
import { applyDecision, type ReviewSession } from "./review-domain";
import { decisionStatusOf } from "./reviewWorkspaceModel";

export function availableTextAgeBands(
  session: ReviewSession,
  id: string,
  policyId: unknown
): readonly { width: AgeBandWidth; label: string }[] {
  const detection = session.detections.find((candidate) => candidate.id === id);
  if (
    !detection ||
    detection.type !== "EDAD" ||
    detection.subtype !== "anios" ||
    detection.source !== "engine" ||
    detection.requiresReview !== true ||
    detection.lowConfidence === true ||
    decisionStatusOf(session, id) !== "pending" ||
    !Number.isInteger(detection.start) ||
    !Number.isInteger(detection.end) ||
    detection.start < 0 ||
    detection.end <= detection.start ||
    detection.end > session.originalText.length ||
    detection.original !== session.originalText.slice(detection.start, detection.end) ||
    session.detections.some(
      (other) => other.id !== id && other.start < detection.end && detection.start < other.end
    )
  )
    return [];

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
