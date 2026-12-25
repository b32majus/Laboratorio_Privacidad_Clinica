import { applyDecision, type ReviewDetection, type ReviewSession } from "./review-domain";
import { eligibleNarrativeTreatmentDetection } from "./text-treatment-eligibility.d026";
import { formatStudyId } from "../structured/study-id";
import { resolveStudyIdPrefix } from "../structured/output-options";
export type TextIdentityGroup = NonNullable<ReviewSession["identityGroups"]>[number];
export type TextIdentityInput = {
  readonly referenceId: string;
  readonly memberIds: readonly string[];
  readonly prefix?: string;
  readonly referenceKind?: ReferenceKind;
};
const fail = (): never => {
  throw new Error("Invalid identity correspondence");
};
const EMPTY: readonly TextIdentityGroup[] = Object.freeze([]);
const LABEL =
  /^(?:NHC|N\.H\.C\.|N[º°]?\s*Historia(?:\s+cl[ií]nica)?|Historia(?:\s+cl[ií]nica)?|H\.?C\.?)\s*[:\-]?\s*/i;
const CODE = /^(?:\d+|[A-Z0-9]{2,}[/-][A-Z0-9]{3,})$/i;
const GROUP_CODE = /^[A-Z][A-Z0-9]{0,9}_\d{3,}$/;
/** An exact value, not an identity inference. Leading zeros and case are significant. */
export function identityReferenceValue(original: string): string | undefined {
  const code = original.trim().replace(LABEL, "");
  return CODE.test(code) ? code : undefined;
}
function referenceValue(session: ReviewSession, d: ReviewDetection): string | undefined {
  if (d.type !== "IDENTIFICADOR" || d.subtype !== "nhc" || d.proposed !== "") return undefined;
  const code = identityReferenceValue(d.original);
  if (!code || /[\p{L}\p{N}/-]/u.test(session.originalText.charAt(d.end))) return undefined;
  if (!LABEL.test(d.original.trim())) {
    if (/[\p{L}\p{N}/-]/u.test(session.originalText.charAt(d.start - 1))) return undefined;
    if (
      /^\d+$/.test(code) &&
      !/(?:^|[^\p{L}\p{N}])(?:NHC|N\.H\.C\.|N[º°]?\s*Historia(?:\s+cl[ií]nica)?|Historia(?:\s+cl[ií]nica)?|H\.?C\.?)\s*[:\-]?\s*$/iu.test(
        session.originalText.slice(0, d.start)
      )
    )
      return undefined;
  }
  return code;
}
const isName = (d: ReviewDetection) =>
  d.type === "NOMBRE" && d.subtype === "paciente" && d.original.trim().length > 0;
export const REFERENCE_KINDS = [
  "nhc",
  "dni",
  "nie",
  "tarjeta_sanitaria",
  "pasaporte",
  "nuss",
  "codigo_identidad",
  "paciente",
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];
export const REFERENCE_LABELS: Record<ReferenceKind, string> = {
  nhc: "Número de historia clínica (NHC)",
  dni: "DNI",
  nie: "NIE",
  tarjeta_sanitaria: "Tarjeta sanitaria",
  pasaporte: "Pasaporte",
  nuss: "Número de Seguridad Social",
  codigo_identidad: "Identificador de paciente",
  paciente: "Nombre del paciente",
};
export function isReferenceKind(kind: unknown): kind is ReferenceKind {
  return REFERENCE_KINDS.some((k) => k === kind);
}
/** Shared value syntax for session and confidential mapping validation.
 * No fuzzy matching or numeric conversion. Names are never grouping keys. */
export function referenceIdentityKey(
  kind: ReferenceKind,
  original: string,
  id: string
): string | undefined {
  const raw = original.trim();
  if (kind === "paciente") return raw && /\p{L}/u.test(raw) ? "name:" + id : undefined;
  let value: string | undefined;
  switch (kind) {
    case "nhc":
      value = identityReferenceValue(raw);
      break;
    case "dni":
      value = /^\d{8}[A-Za-z]$/.test(raw) ? raw.toUpperCase() : undefined;
      break;
    case "nie":
      value = /^[XYZxyz]\d{7}[A-Za-z]$/.test(raw) ? raw.toUpperCase() : undefined;
      break;
    case "nuss":
      value = /^(?:\d{12}|\d{2}[/ ]\d{8}[/ ]\d{2})$/.test(raw)
        ? raw.replace(/[/ ]/g, "")
        : undefined;
      break;
    case "tarjeta_sanitaria":
      value = /^[A-Z0-9][A-Z0-9 -]{4,39}$/i.test(raw) && /\d/.test(raw) ? raw : undefined;
      break;
    case "pasaporte":
    case "codigo_identidad":
      value =
        /^[A-Z0-9]+(?:[_/-][A-Z0-9]+)*$/i.test(raw) &&
        /\d/.test(raw) &&
        raw.length >= 4 &&
        raw.length <= 64
          ? raw
          : undefined;
      break;
  }
  return value === undefined ? undefined : kind + ":" + value;
}
function referenceKey(
  session: ReviewSession,
  d: ReviewDetection,
  kind: ReferenceKind
): string | undefined {
  if (kind === "paciente")
    return isName(d) ? referenceIdentityKey(kind, d.original, d.id) : undefined;
  if (d.type !== "IDENTIFICADOR" || d.subtype !== kind || d.proposed !== "") return undefined;
  if (kind === "nhc" && !referenceValue(session, d)) return undefined;
  if (
    kind !== "nhc" &&
    (/[\p{L}\p{N}_/-]/u.test(session.originalText.charAt(d.start - 1)) ||
      /[\p{L}\p{N}_/-]/u.test(session.originalText.charAt(d.end)))
  )
    return undefined;
  // Generic identity codes also identify professionals and institutions; only
  // the explicit patient-labelled variant can serve as patient authority.
  if (
    kind === "codigo_identidad" &&
    !/(?:^|[^\p{L}\p{N}])(?:c[oó]digo|identificador|ID)[ \t]+(?:(?:de|del)[ \t]+)?(?:la[ \t]+)?paciente[ \t]*[:\-]?[ \t]*$/iu.test(
      session.originalText.slice(0, d.start)
    )
  )
    return undefined;
  return referenceIdentityKey(kind, d.original, d.id);
}
export function eligibleReferenceCandidates(
  session: ReviewSession,
  kind: ReferenceKind
): readonly ReviewDetection[] {
  return session.detections.filter(
    (d) =>
      referenceKey(session, d, kind) !== undefined &&
      eligibleNarrativeTreatmentDetection(session, d.id)
  );
}
function groupReplacement(group: TextIdentityGroup, d: ReviewDetection): string {
  return group.referenceKind !== undefined || isName(d) ? group.code : "";
}
function detection(session: ReviewSession, id: string): ReviewDetection {
  return session.detections.find((d) => d.id === id) ?? fail();
}
function containsCode(value: string | undefined, code: string): boolean {
  return value?.toUpperCase().includes(code.toUpperCase()) ?? false;
}
function effectiveReplacement(session: ReviewSession, d: ReviewDetection): string | undefined {
  const decision = session.decisions[d.id];
  return decision?.status === "modified"
    ? decision.replacement
    : decision?.status === "accepted"
      ? d.proposed
      : undefined;
}
function validateMembers(
  session: ReviewSession,
  memberIds: readonly string[],
  referenceId: string,
  kind?: string
): string {
  if (
    !Array.isArray(memberIds) ||
    memberIds.length < (kind === undefined ? 2 : 1) ||
    memberIds[0] !== referenceId ||
    memberIds.some((id) => typeof id !== "string") ||
    new Set(memberIds).size !== memberIds.length
  )
    return fail();
  const selected = memberIds.map(
    (id) => eligibleNarrativeTreatmentDetection(session, id) ?? fail()
  );
  if (kind !== undefined) {
    if (!isReferenceKind(kind)) return fail();
    const key = referenceKey(session, selected[0], kind);
    if (!key || selected.some((d) => referenceKey(session, d, kind) !== key)) return fail();
    // A single reference kind/value has one complete explicit group. A name
    // alone is one occurrence, not proof that matching names are the same person.
    if (
      session.detections.some(
        (d) => referenceKey(session, d, kind) === key && !memberIds.includes(d.id)
      )
    )
      return fail();
    return key;
  }
  const value = referenceValue(session, selected[0]);
  if (
    !value ||
    !selected.some(isName) ||
    selected.some((d) => !isName(d) && referenceValue(session, d) !== value)
  )
    return fail();
  return "nhc:" + value;
}
export function getTextIdentityGroups(session: ReviewSession): readonly TextIdentityGroup[] {
  if (session.identityGroups === undefined) return EMPTY;
  const groups = session.identityGroups;
  if (!Array.isArray(groups) || !groups.length) return fail();
  const kinds = new Set<string>();
  const all = new Set<string>(),
    codes = new Set<string>(),
    refs = new Set<string>();
  for (const g of groups) {
    if (
      !g ||
      typeof g !== "object" ||
      Object.keys(g).sort().join(",") !==
        (g.referenceKind === undefined
          ? "code,confirmed,memberIds,referenceId"
          : "code,confirmed,memberIds,referenceId,referenceKind") ||
      (g.referenceKind !== undefined && !isReferenceKind(g.referenceKind)) ||
      g.confirmed !== true ||
      typeof g.code !== "string" ||
      !GROUP_CODE.test(g.code) ||
      codes.has(g.code) ||
      typeof g.referenceId !== "string" ||
      !Array.isArray(g.memberIds)
    )
      return fail();
    kinds.add(g.referenceKind ?? "nhc");
    if (kinds.size !== 1) return fail();
    const decisions = { ...session.decisions };
    for (const id of g.memberIds) {
      if (all.has(id)) return fail();
      all.add(id);
      const d = detection(session, id),
        dec = decisions[id];
      if (dec?.status !== "modified" || dec.replacement !== groupReplacement(g, d)) return fail();
      delete decisions[id];
    }
    const value = validateMembers(
      { ...session, decisions },
      g.memberIds,
      g.referenceId,
      g.referenceKind
    );
    if (
      refs.has(value) ||
      containsCode(session.originalText, g.code) ||
      session.detections.some(
        (d) => !g.memberIds.includes(d.id) && containsCode(effectiveReplacement(session, d), g.code)
      )
    )
      return fail();
    refs.add(value);
    codes.add(g.code);
  }
  return groups;
}
export function eligibleTextIdentityMembers(session: ReviewSession): readonly ReviewDetection[] {
  return session.detections.filter(
    (d) =>
      eligibleNarrativeTreatmentDetection(session, d.id) !== undefined &&
      (isName(d) || referenceValue(session, d) !== undefined)
  );
}
export function previewTextIdentityGroup(
  session: ReviewSession,
  input: TextIdentityInput,
  policy: unknown
) {
  if (
    policy !== "standard" ||
    !input ||
    typeof input.referenceId !== "string" ||
    (input.prefix !== undefined && typeof input.prefix !== "string")
  )
    return fail();
  const groups = getTextIdentityGroups(session);
  if (groups.some((g) => (g.referenceKind ?? "nhc") !== (input.referenceKind ?? "nhc")))
    return fail();
  const value = validateMembers(session, input.memberIds, input.referenceId, input.referenceKind);
  if (
    groups.some((g) => {
      const ref = detection(session, g.referenceId);
      const key =
        g.referenceKind === undefined
          ? "nhc:" + referenceValue(session, ref)
          : isReferenceKind(g.referenceKind)
            ? referenceKey(session, ref, g.referenceKind)
            : undefined;
      return key === value;
    })
  )
    return fail();
  const prefix = resolveStudyIdPrefix(input.prefix);
  if (prefix.status !== "valid") return fail();
  const occupied = [
    session.originalText,
    ...groups.map((g) => g.code),
    ...session.detections.flatMap((d) => [d.proposed, effectiveReplacement(session, d)]),
  ]
    .filter((s): s is string => typeof s === "string")
    .map((s) => s.toUpperCase());
  for (let i = 1; i < 1000000; i++) {
    const code = formatStudyId(i, prefix.prefix);
    if (!occupied.some((s) => s.includes(code)) && !groups.some((g) => code.includes(g.code)))
      return Object.freeze({ code });
  }
  return fail();
}
export function confirmTextIdentityGroup(
  current: ReviewSession,
  expected: ReviewSession,
  input: TextIdentityInput,
  policy: unknown,
  code: string
): ReviewSession {
  if (current !== expected || previewTextIdentityGroup(current, input, policy).code !== code)
    return fail();
  const group: TextIdentityGroup = Object.freeze({
    code,
    referenceId: input.referenceId,
    memberIds: Object.freeze([...input.memberIds]),
    confirmed: true,
    ...(input.referenceKind !== undefined ? { referenceKind: input.referenceKind } : {}),
  });
  let next = current;
  for (const id of group.memberIds)
    next = applyDecision(next, id, "modified", {
      replacement: groupReplacement(group, detection(current, id)),
    });
  next = Object.freeze({
    ...next,
    identityGroups: Object.freeze([...getTextIdentityGroups(current), group]),
  });
  getTextIdentityGroups(next);
  return next;
}
export type ReferenceIdentityPlan = readonly TextIdentityGroup[];
export function previewReferenceIdentityPlan(
  session: ReviewSession,
  kind: ReferenceKind,
  ids: readonly string[],
  policy: unknown
): ReferenceIdentityPlan {
  if (
    policy !== "standard" ||
    !isReferenceKind(kind) ||
    ids.length === 0 ||
    new Set(ids).size !== ids.length
  )
    return fail();
  const existing = getTextIdentityGroups(session);
  if (existing.some((g) => (g.referenceKind ?? "nhc") !== kind)) return fail();
  const eligible = new Map(eligibleReferenceCandidates(session, kind).map((d) => [d.id, d]));
  const byKey = new Map<string, string[]>();
  for (const id of ids) {
    const d = eligible.get(id);
    if (!d) return fail();
    const key = referenceKey(session, d, kind) ?? fail();
    const members = byKey.get(key) ?? [];
    members.push(id);
    byKey.set(key, members);
  }
  const occupied = [
    session.originalText,
    ...existing.map((g) => g.code),
    ...session.detections.flatMap((d) => [d.proposed, effectiveReplacement(session, d)]),
  ]
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.toUpperCase());
  const usedKeys = new Set(
    existing.map((g) => {
      const ref = detection(session, g.referenceId);
      return g.referenceKind === undefined
        ? "nhc:" + referenceValue(session, ref)
        : referenceKey(session, ref, kind);
    })
  );
  const plan: TextIdentityGroup[] = [];
  let index = 1;
  for (const members of byKey.values()) {
    const key = validateMembers(session, members, members[0], kind);
    if (usedKeys.has(key)) return fail();
    let code: string;
    do {
      if (index >= 1000000) return fail();
      code = formatStudyId(index++, "PAC");
    } while (
      occupied.some((v) => v.includes(code) || (GROUP_CODE.test(v) && code.includes(v))) ||
      plan.some((g) => code.includes(g.code) || g.code.includes(code))
    );
    plan.push(
      Object.freeze({
        code,
        referenceId: members[0],
        memberIds: Object.freeze([...members]),
        confirmed: true,
        referenceKind: kind,
      })
    );
    usedKeys.add(key);
  }
  return Object.freeze(plan);
}
export function confirmReferenceIdentityPlan(
  current: ReviewSession,
  expected: ReviewSession,
  kind: ReferenceKind,
  ids: readonly string[],
  policy: unknown,
  plan: ReferenceIdentityPlan
): ReviewSession {
  if (current !== expected) return fail();
  const verified = previewReferenceIdentityPlan(current, kind, ids, policy);
  if (JSON.stringify(verified) !== JSON.stringify(plan)) return fail();
  let next = current;
  for (const group of verified)
    for (const id of group.memberIds) {
      next = applyDecision(next, id, "modified", { replacement: group.code });
    }
  next = Object.freeze({
    ...next,
    identityGroups: Object.freeze([...getTextIdentityGroups(current), ...verified]),
  });
  getTextIdentityGroups(next);
  return next;
}

export function undoTextIdentityGroup(
  current: ReviewSession,
  expected: ReviewSession,
  code: string,
  policy: unknown
): ReviewSession {
  if (current !== expected || policy !== "standard") return fail();
  const groups = getTextIdentityGroups(current),
    group = groups.find((g) => g.code === code);
  if (!group) return fail();
  let next = current;
  for (const id of group.memberIds) next = applyDecision(next, id, "pending");
  const { identityGroups: _removed, ...rest } = next;
  void _removed;
  const remaining = groups.filter((g) => g !== group);
  const result = Object.freeze({
    ...rest,
    ...(remaining.length ? { identityGroups: Object.freeze(remaining) } : {}),
  });
  getTextIdentityGroups(result);
  return result;
}
export function assertTextIdentityDecisionAllowed(
  session: ReviewSession,
  id: string,
  status?: string,
  extras?: { readonly replacement?: string }
): void {
  const groups = getTextIdentityGroups(session);
  if (!groups.length) return;
  const d = detection(session, id),
    replacement =
      status === "modified" ? extras?.replacement : status === "accepted" ? d.proposed : undefined;
  if (groups.some((g) => g.memberIds.includes(id) || containsCode(replacement, g.code))) fail();
}
export function assertTextIdentityManualAllowed(
  session: ReviewSession,
  span: { start: number; end: number }
): void {
  if (
    getTextIdentityGroups(session).some((g) =>
      g.memberIds.some((id) => {
        const d = detection(session, id);
        return d.start < span.end && span.start < d.end;
      })
    )
  )
    fail();
}
