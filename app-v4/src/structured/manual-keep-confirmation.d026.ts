import type { PrivacyPolicyId } from "../domain/job";
import type { StructuredConfiguration } from "./configuration";
import { deriveExceptionInventory, type ExceptionColumnRecord } from "./exception-inventory.d026";

export type ManualKeepKind = "generic-text" | "generic-signal" | "episode";
type Scope = { readonly jobId: string; readonly policyId: PrivacyPolicyId };
type Receipt = Scope & { readonly indices: ReadonlySet<number> };
const receipts = new WeakMap<StructuredConfiguration, Receipt>();

/** This is an informed semantic correction, not a detector exemption. */
export function manualKeepKind(
  configuration: StructuredConfiguration,
  index: number,
  record?: ExceptionColumnRecord
): ManualKeepKind | null {
  const col = configuration.columns[index];
  if (
    !col ||
    col.actionLocked ||
    col.effectiveAction !== "keep" ||
    (!col.overridden && col.actionSource !== "explicit") ||
    configuration.groupClassifiedIndices.includes(index)
  )
    return null;
  const r = record ?? deriveExceptionInventory(configuration).columns[index];
  if (!r || r.reasons.includes("coverage-incomplete")) return null;
  if (r.category === "episode-id" && col.effectiveClass === "insensitive") return "episode";
  if (
    !col.requiresReview &&
    r.category === "uncertain" &&
    r.reasons.includes("content-in-unrecognised-column")
  )
    return "generic-signal";
  if (
    col.inferredType === "text" &&
    ["free-text", "uncertain", "no-signal"].includes(r.category) &&
    !r.reasons.some(
      (reason) =>
        reason.startsWith("header") ||
        reason.startsWith("content:") ||
        reason === "content-unlabelled-date"
    ) &&
    !col.requiresReview
  )
    return "generic-text";
  return null;
}

export function manualKeepConfirmed(
  configuration: StructuredConfiguration,
  index: number,
  scope: Scope
): boolean {
  const r = receipts.get(configuration);
  return !!r && r.jobId === scope.jobId && r.policyId === scope.policyId && r.indices.has(index);
}

export function pendingManualKeeps(
  configuration: StructuredConfiguration,
  scope: Scope
): readonly number[] {
  const inventory = deriveExceptionInventory(configuration);
  return inventory.columns
    .filter(
      (r) =>
        manualKeepKind(configuration, r.columnIndex, r) !== null &&
        !manualKeepConfirmed(configuration, r.columnIndex, scope)
    )
    .map((r) => r.columnIndex);
}

export function transferManualKeeps(
  previous: StructuredConfiguration,
  next: StructuredConfiguration,
  scope: Scope
): void {
  if (
    previous === next ||
    previous.grid !== next.grid ||
    previous.selectedPatientIdColumn !== next.selectedPatientIdColumn
  )
    return;
  const r = receipts.get(previous);
  if (!r || r.jobId !== scope.jobId || r.policyId !== scope.policyId) return;
  const indices = new Set<number>();
  const inventory = deriveExceptionInventory(next);
  for (const i of r.indices) {
    const a = previous.columns[i],
      b = next.columns[i];
    if (
      a &&
      b &&
      a.effectiveClass === b.effectiveClass &&
      a.effectiveAction === b.effectiveAction &&
      a.dateRole === b.dateRole &&
      a.overridden === b.overridden &&
      a.actionSource === b.actionSource &&
      manualKeepKind(next, i, inventory.columns[i]) !== null
    )
      indices.add(i);
  }
  const existing = receipts.get(next);
  if (existing?.jobId === scope.jobId && existing.policyId === scope.policyId)
    for (const i of existing.indices) indices.add(i);
  if (indices.size) receipts.set(next, { ...scope, indices });
}

/** Called only after the actual second confirmation, with the current candidate. */
export function confirmManualKeeps(
  configuration: StructuredConfiguration,
  indices: readonly number[],
  scope: Scope
): boolean {
  const inventory = deriveExceptionInventory(configuration);
  if (
    !inventory.coverage.complete ||
    !indices.length ||
    new Set(indices).size !== indices.length ||
    indices.some(
      (i) =>
        !inventory.columns[i] || manualKeepKind(configuration, i, inventory.columns[i]) === null
    )
  )
    return false;
  const prior = receipts.get(configuration);
  const old =
    prior?.jobId === scope.jobId && prior.policyId === scope.policyId ? prior.indices : [];
  receipts.set(configuration, { ...scope, indices: new Set([...old, ...indices]) });
  return true;
}

export function invalidateManualKeeps(configuration: StructuredConfiguration): void {
  receipts.delete(configuration);
}
