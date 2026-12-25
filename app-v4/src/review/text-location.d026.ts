import { generalizedLocationLabel } from "../engine/location-generalization";
import { lookupPolicyProfile } from "../engine/policy";
import { applyDecision, type ReviewSession } from "./review-domain";
import { eligibleNarrativeTreatmentDetection } from "./text-treatment-eligibility.d026";

export type TextLocationTreatment = "pseudonymize" | "generalize" | "remove";

export function availableTextLocationTreatments(
  session: ReviewSession,
  id: string,
  policyId: unknown
): readonly { action: TextLocationTreatment; label: string }[] {
  let profile;
  try {
    profile = lookupPolicyProfile(policyId);
  } catch {
    return [];
  }
  const detection = eligibleNarrativeTreatmentDetection(session, id);
  if (
    !detection ||
    detection.type !== "UBICACION" ||
    (detection.subtype !== "hospital" && detection.subtype !== "ciudad")
  )
    return [];

  const treatments: { action: TextLocationTreatment; label: string }[] = [];
  const aliasPattern = detection.subtype === "hospital" ? /^Centro [A-Z]$/ : /^Ciudad [A-Z]$/;
  const alias = typeof detection.proposed === "string" ? detection.proposed.trim() : "";
  if (
    !profile.strictMode &&
    aliasPattern.test(alias) &&
    alias.trim().toLocaleLowerCase() !== detection.original.trim().toLocaleLowerCase()
  )
    treatments.push({ action: "pseudonymize", label: alias });
  treatments.push({
    action: "generalize",
    label: generalizedLocationLabel(detection.subtype === "hospital" ? "center" : "locality"),
  });
  treatments.push({ action: "remove", label: "" });
  return treatments;
}

export function confirmTextLocationTreatment(
  current: ReviewSession,
  expected: ReviewSession,
  id: string,
  action: unknown,
  policyId: unknown
): ReviewSession {
  const option = availableTextLocationTreatments(current, id, policyId).find(
    (candidate) => candidate.action === action
  );
  if (current !== expected || !option)
    throw new Error("Invalid narrative location treatment confirmation");
  return applyDecision(current, id, "modified", { replacement: option.label });
}
