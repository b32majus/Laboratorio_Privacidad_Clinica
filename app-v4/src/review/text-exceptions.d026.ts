import { applyDecision, type ReviewDetection, type ReviewSession } from "./review-domain";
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
