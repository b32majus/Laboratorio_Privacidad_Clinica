/** E2b: a confirmed preservation intent, not an output permission.
 * Bound to one exact in-memory structured preparation. E3/E4 must consume
 * this decision through a separately validated productive disposition.
 */
import { deriveClinicalPreservationCandidates } from "./clinical-preservation.d026";
import type { StructuredConfiguration } from "./configuration";
import type { StructuredTransformPlan } from "./transform-plan";
import type { StructuredOutputPreparation } from "./transformed-dataset";

export type ClinicalPreservationScope = {
  readonly jobId: string;
  readonly configuration: StructuredConfiguration;
  readonly plan: StructuredTransformPlan;
  readonly preparation: StructuredOutputPreparation;
};
export type ClinicalPreservationDecision = {
  readonly disposition: "preserve-clinical-confirmed-pending-check";
  readonly columns: readonly { readonly columnIndex: number; readonly schemaId: string }[];
};
export type ClinicalPreservationConfirm = (
  scope: ClinicalPreservationScope,
  indices: readonly number[],
  excluded: readonly number[]
) => boolean;
export type ClinicalPreservationInvalidate = (scope: ClinicalPreservationScope) => void;
const scopes = new WeakMap<ClinicalPreservationDecision, ClinicalPreservationScope>();
export function confirmClinicalPreservationDecision(
  current: ClinicalPreservationScope | null,
  expected: ClinicalPreservationScope,
  indices: readonly number[],
  excluded: readonly number[]
): ClinicalPreservationDecision | null {
  if (
    current !== expected ||
    current.plan.jobSeed !== current.jobId ||
    indices.length === 0 ||
    new Set(indices).size !== indices.length
  )
    return null;
  const evidence = deriveClinicalPreservationCandidates(current.configuration);
  if (!evidence.coverage.complete) return null;
  const blocked = new Set(excluded);
  const members: { columnIndex: number; schemaId: string }[] = [];
  for (const index of indices) {
    if (!Number.isInteger(index) || blocked.has(index)) return null;
    const candidate = evidence.columns[index];
    if (!candidate?.eligible || candidate.columnIndex !== index || candidate.schemaId === null)
      return null;
    members.push(Object.freeze({ columnIndex: index, schemaId: candidate.schemaId }));
  }
  members.sort((a, b) => a.columnIndex - b.columnIndex);
  const decision = Object.freeze({
    disposition: "preserve-clinical-confirmed-pending-check" as const,
    columns: Object.freeze(members),
  });
  scopes.set(decision, current);
  return decision;
}
export function currentClinicalPreservationDecision(
  scope: ClinicalPreservationScope | null,
  decision: ClinicalPreservationDecision | null
): ClinicalPreservationDecision | null {
  return scope !== null && decision !== null && scopes.get(decision) === scope ? decision : null;
}

/** Revocation removes the receipt itself, not just its React visibility. */
export function revokeClinicalPreservationDecision(
  decision: ClinicalPreservationDecision | null
): void {
  if (decision !== null) scopes.delete(decision);
}
/** The pending plan replaces the original preparation without changing its
 * input or policy. Transfer is allowed only to the exact confirmed members.
 * No ready output is accepted by this transition. */
export function transferClinicalPreservationDecision(
  previous: ClinicalPreservationScope,
  next: ClinicalPreservationScope,
  decision: ClinicalPreservationDecision,
  commit = true
): boolean {
  if (
    currentClinicalPreservationDecision(previous, decision) === null ||
    previous === next ||
    previous.configuration !== next.configuration ||
    previous.jobId !== next.jobId ||
    previous.plan.policyId !== next.plan.policyId ||
    next.plan.jobSeed !== next.jobId ||
    (next.preparation.status !== "blocked" && next.plan !== previous.plan) ||
    next.plan.dispositionsReady
  )
    return false;
  const pending = next.plan.columns.filter(
    (c) => c.disposition.kind === "preserve-clinical-pending"
  );
  if (
    pending.length !== decision.columns.length ||
    !decision.columns.every((m) =>
      pending.some(
        (c) =>
          c.columnIndex === m.columnIndex &&
          c.disposition.kind === "preserve-clinical-pending" &&
          c.disposition.schemaId === m.schemaId
      )
    )
  )
    return false;
  if (commit) scopes.set(decision, next);
  return true;
}
export function validatedClinicalPreservationMembers(
  scope: ClinicalPreservationScope,
  decision: ClinicalPreservationDecision
): ReadonlyMap<number, string> | null {
  if (currentClinicalPreservationDecision(scope, decision) === null) return null;
  const evidence = deriveClinicalPreservationCandidates(scope.configuration);
  if (!evidence.coverage.complete) return null;
  const members = new Map<number, string>();
  for (const member of decision.columns) {
    const candidate = evidence.columns[member.columnIndex];
    if (
      !candidate?.eligible ||
      candidate.schemaId !== member.schemaId ||
      members.has(member.columnIndex)
    )
      return null;
    members.set(member.columnIndex, member.schemaId);
  }
  return members.size > 0 ? members : null;
}
