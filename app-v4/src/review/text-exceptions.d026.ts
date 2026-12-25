import { applyDecision, type ReviewDetection, type ReviewSession } from "./review-domain";
import { eligibleNarrativeTreatmentDetection } from "./text-treatment-eligibility.d026";
import { decisionStatusOf } from "./reviewWorkspaceModel";

export type TextExceptionCategory =
  "direct" | "patient" | "professional" | "place" | "age" | "date" | "uncertain";

const CATEGORY_ORDER: readonly TextExceptionCategory[] = [
  "direct",
  "patient",
  "professional",
  "place",
  "age",
  "date",
  "uncertain",
];

function categoryOf(detection: ReviewDetection): TextExceptionCategory {
  if (detection.source === "manual" || detection.lowConfidence === true) return "uncertain";
  switch (detection.type) {
    case "IDENTIFICADOR":
      if (
        [
          "dni",
          "nie",
          "tarjeta_sanitaria",
          "telefono",
          "email",
          "direccion",
          "pasaporte",
          "nuss",
        ].includes(detection.subtype ?? "")
      )
        return "direct";
      return detection.subtype === "nhc" ? "patient" : "uncertain";
    case "NOMBRE":
      if (detection.subtype === "paciente") return "patient";
      if (detection.subtype === "profesional") return "professional";
      return "uncertain";
    case "UBICACION":
      return detection.subtype === "hospital" || detection.subtype === "ciudad"
        ? "place"
        : "uncertain";
    case "EDAD":
      return "age";
    case "FECHA":
      return "date";
    default:
      return "uncertain";
  }
}

export function textExceptionCategory(detection: ReviewDetection): TextExceptionCategory {
  return categoryOf(detection);
}

export function textExceptionGroups(session: ReviewSession): readonly {
  readonly category: TextExceptionCategory;
  readonly detections: readonly ReviewDetection[];
  readonly pendingCount: number;
}[] {
  return CATEGORY_ORDER.flatMap((category) => {
    const detections = session.detections
      .map((detection, index) => ({ detection, index }))
      .filter(({ detection }) => categoryOf(detection) === category)
      .sort(
        (a, b) =>
          a.detection.start - b.detection.start ||
          a.detection.end - b.detection.end ||
          a.index - b.index
      )
      .map(({ detection }) => detection);
    return detections.length
      ? [
          {
            category,
            detections,
            pendingCount: detections.filter(
              (detection) => decisionStatusOf(session, detection.id) === "pending"
            ).length,
          },
        ]
      : [];
  });
}

function isEligibleDirectDeletion(session: ReviewSession, detection: ReviewDetection): boolean {
  return (
    categoryOf(detection) === "direct" &&
    decisionStatusOf(session, detection.id) === "pending" &&
    detection.source === "engine" &&
    detection.requiresReview === true &&
    detection.proposed === "" &&
    detection.end > detection.start &&
    !session.detections.some(
      (other) =>
        other.id !== detection.id && other.start < detection.end && detection.start < other.end
    )
  );
}

export function eligibleDirectDeletionIds(session: ReviewSession): readonly string[] {
  return session.detections
    .filter((detection) => isEligibleDirectDeletion(session, detection))
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((detection) => detection.id);
}

export function confirmDirectDeletions(
  current: ReviewSession,
  expected: ReviewSession,
  ids: readonly string[]
): ReviewSession {
  if (
    current !== expected ||
    ids.length === 0 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => {
      const detection = current.detections.find((candidate) => candidate.id === id);
      return !detection || !isEligibleDirectDeletion(current, detection);
    })
  )
    throw new Error("Invalid direct deletion confirmation");

  return ids.reduce((session, id) => applyDecision(session, id, "accepted"), current);
}

export type SelectedProposalAction = "accept" | "delete";

/** Only existing independent proposals; never grant identity or clinical exceptions. */
export function eligibleSelectedProposalIds(session: ReviewSession): readonly string[] {
  return session.detections
    .filter((d) => {
      const category = categoryOf(d);
      if (category === "direct") return isEligibleDirectDeletion(session, d);
      if (category !== "patient" && category !== "professional" && category !== "place")
        return false;
      if (!eligibleNarrativeTreatmentDetection(session, d.id)) return false;
      if (session.identityGroups?.some((g) => g.memberIds.includes(d.id))) return false;
      return (
        d.proposed !== undefined &&
        (d.proposed === "" ||
          (d.proposed.trim().length > 0 &&
            d.proposed.normalize("NFKC").trim().toLowerCase() !==
              d.original.normalize("NFKC").trim().toLowerCase()))
      );
    })
    .map((d) => d.id);
}

export function confirmSelectedTextProposals(
  current: ReviewSession,
  expected: ReviewSession,
  ids: readonly string[],
  action: SelectedProposalAction
): ReviewSession {
  const eligible = new Set(eligibleSelectedProposalIds(current));
  const selected = ids.map((id) => current.detections.find((d) => d.id === id));
  if (
    current !== expected ||
    (action !== "accept" && action !== "delete") ||
    ids.length === 0 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !eligible.has(id)) ||
    selected.some((d) => !d || categoryOf(d) !== categoryOf(selected[0]!))
  ) {
    throw new Error("Invalid selected proposal confirmation");
  }
  // The complete selection is validated before any canonical decision is derived.
  // Accept preserves each proposal exactly; delete is the existing empty modification.
  return selected.reduce(
    (s, d) =>
      action === "accept" || d!.proposed === ""
        ? applyDecision(s, d!.id, "accepted")
        : applyDecision(s, d!.id, "modified", { replacement: "" }),
    current
  );
}

export function nextExceptionPending(session: ReviewSession, afterId: string): string | null {
  const groups = textExceptionGroups(session);
  const allPending = groups.flatMap((group) =>
    group.detections.filter((detection) => decisionStatusOf(session, detection.id) === "pending")
  );
  if (allPending.length === 0) return null;

  const after = session.detections.find((detection) => detection.id === afterId);
  if (!after) return allPending[0].id;

  const category = categoryOf(after);
  const group = groups.find((candidate) => candidate.category === category);
  const sameCategory = (group?.detections ?? []).filter(
    (detection) => decisionStatusOf(session, detection.id) === "pending"
  );
  if (allPending.length === 1 && allPending[0].id === afterId) return afterId;

  if (sameCategory.length > 0) {
    const later = sameCategory.find(
      (detection) =>
        detection.id !== afterId &&
        (detection.start > after.start ||
          (detection.start === after.start && detection.end > after.end))
    );
    if (later) return later.id;
    const earlier = sameCategory.find((detection) => detection.id !== afterId);
    if (earlier) return earlier.id;
  }

  const categoryIndex = CATEGORY_ORDER.indexOf(category);
  for (let step = 1; step < CATEGORY_ORDER.length; step += 1) {
    const nextCategory = CATEGORY_ORDER[(categoryIndex + step) % CATEGORY_ORDER.length];
    const nextGroup = groups.find((candidate) => candidate.category === nextCategory);
    const next = nextGroup?.detections.find(
      (detection) => decisionStatusOf(session, detection.id) === "pending"
    );
    if (next) return next.id;
  }
  return allPending[0].id;
}
