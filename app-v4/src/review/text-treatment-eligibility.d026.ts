import { type ReviewDetection, type ReviewSession } from "./review-domain";
import { decisionStatusOf } from "./reviewWorkspaceModel";

export function eligibleNarrativeTreatmentDetection(
  session: ReviewSession,
  id: string
): ReviewDetection | undefined {
  const detection = session.detections.find((candidate) => candidate.id === id);
  if (
    !detection ||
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
    return undefined;
  return detection;
}
