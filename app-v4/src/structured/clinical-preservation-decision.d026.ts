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
