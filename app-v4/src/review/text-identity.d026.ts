import { applyDecision, type ReviewDetection, type ReviewSession } from "./review-domain";
import { eligibleNarrativeTreatmentDetection } from "./text-treatment-eligibility.d026";
import { formatStudyId } from "../structured/study-id";
import { resolveStudyIdPrefix } from "../structured/output-options";
export type TextIdentityGroup = NonNullable<ReviewSession["identityGroups"]>[number];
export type TextIdentityInput = {
  readonly referenceId: string;
  readonly memberIds: readonly string[];
  readonly prefix?: string;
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
  referenceId: string
): string {
  if (
    !Array.isArray(memberIds) ||
    memberIds.length < 2 ||
    memberIds[0] !== referenceId ||
    memberIds.some((id) => typeof id !== "string") ||
    new Set(memberIds).size !== memberIds.length
  )
    return fail();
  const selected = memberIds.map(
    (id) => eligibleNarrativeTreatmentDetection(session, id) ?? fail()
  );
  const value = referenceValue(session, selected[0]);
  if (
    !value ||
    !selected.some(isName) ||
    selected.some((d) => !isName(d) && referenceValue(session, d) !== value)
  )
    return fail();
  return value;
}
export function getTextIdentityGroups(session: ReviewSession): readonly TextIdentityGroup[] {
  if (session.identityGroups === undefined) return EMPTY;
  const groups = session.identityGroups;
  if (!Array.isArray(groups) || !groups.length) return fail();
  const all = new Set<string>(),
    codes = new Set<string>(),
    refs = new Set<string>();
  for (const g of groups) {
    if (
      !g ||
      typeof g !== "object" ||
      Object.keys(g).sort().join(",") !== "code,confirmed,memberIds,referenceId" ||
      g.confirmed !== true ||
      typeof g.code !== "string" ||
      !GROUP_CODE.test(g.code) ||
      codes.has(g.code) ||
      typeof g.referenceId !== "string" ||
      !Array.isArray(g.memberIds)
    )
      return fail();
    const decisions = { ...session.decisions };
    for (const id of g.memberIds) {
      if (all.has(id)) return fail();
      all.add(id);
      const d = detection(session, id),
        dec = decisions[id];
      if (dec?.status !== "modified" || dec.replacement !== (isName(d) ? g.code : ""))
        return fail();
      delete decisions[id];
    }
    const value = validateMembers({ ...session, decisions }, g.memberIds, g.referenceId);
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
  const value = validateMembers(session, input.memberIds, input.referenceId);
  if (groups.some((g) => referenceValue(session, detection(session, g.referenceId)) === value))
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
  });
  let next = current;
  for (const id of group.memberIds)
    next = applyDecision(next, id, "modified", {
      replacement: isName(detection(current, id)) ? code : "",
    });
  next = Object.freeze({
    ...next,
    identityGroups: Object.freeze([...getTextIdentityGroups(current), group]),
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
