/** E3b structured exact-treatment evidence. Does not modify a class or
 * unlock a plan. Scope is the same exact in-memory preparation used by E2.
 */
import { purposeTreatmentAllowed } from "../privacy-gate/purpose-policy.d026";
import type { ExactClinicalTreatment } from "../review/text-exact-clinical.d026";
import { deriveExceptionInventory } from "./exception-inventory.d026";
import { parseStructuredDateCell } from "./date-age";
import { isBlankCell } from "./grid";
import type { ClinicalPreservationScope } from "./clinical-preservation-decision.d026";
export type ExactStructuredDecision = {
  readonly columnIndex: number;
  readonly treatment: ExactClinicalTreatment;
};
const scopes = new WeakMap<ExactStructuredDecision, ClinicalPreservationScope>();
export function availableExactStructuredTreatment(
  scope: ClinicalPreservationScope,
  index: number
): ExactClinicalTreatment | null {
  const c = scope.configuration.columns[index];
  if (
    !Number.isInteger(index) ||
    !c ||
    c.columnIndex !== index ||
    scope.plan.jobSeed !== scope.jobId ||
    scope.configuration.groupClassifiedIndices.includes(index) ||
    c.effectiveClass === "identifier" ||
    (scope.configuration.patientId.status === "resolved" &&
      scope.configuration.patientId.columnIndex === index)
  )
    return null;
  const inventory = deriveExceptionInventory(scope.configuration);
  if (!inventory.coverage.complete) return null;
  const category = inventory.columns[index]?.category;
  const action =
    category === "age" && c.dateRole === "none"
      ? "exact-age"
      : category === "care-date" && c.dateRole !== "birth"
        ? "exact-care-date"
        : null;
  if (!action || !purposeTreatmentAllowed(scope.plan.policyId, action)) return null;
  let nonempty = 0;
  for (const row of scope.configuration.grid.rows) {
    const cell = row[index];
    if (isBlankCell(cell)) continue;
    nonempty++;
    if (action === "exact-care-date") {
      if (parseStructuredDateCell(cell).kind !== "parsed") return null;
    } else {
      const age =
        typeof cell === "number"
          ? cell
          : typeof cell === "string" && /^(?:0|[1-9]\d{0,2})$/.test(cell)
            ? Number(cell)
            : NaN;
      if (!Number.isSafeInteger(age) || age < 0 || age > 130) return null;
    }
  }
  return nonempty ? action : null;
}
export function confirmExactStructuredTreatment(
  current: ClinicalPreservationScope | null,
  expected: ClinicalPreservationScope,
  index: number,
  treatment: ExactClinicalTreatment
): ExactStructuredDecision | null {
  if (current !== expected || availableExactStructuredTreatment(expected, index) !== treatment)
    return null;
  const receipt = Object.freeze({ columnIndex: index, treatment });
  scopes.set(receipt, expected);
  return receipt;
}
export function validateExactStructuredTreatment(
  scope: ClinicalPreservationScope,
  receipt: ExactStructuredDecision
): boolean {
  return (
    scopes.get(receipt) === scope &&
    availableExactStructuredTreatment(scope, receipt.columnIndex) === receipt.treatment
  );
}
export function revokeExactStructuredTreatment(receipt: ExactStructuredDecision): void {
  scopes.delete(receipt);
}

/** Transfer only to a blocked plan with exactly these confirmed dispositions. */
export function transferExactStructuredTreatments(
  previous: ClinicalPreservationScope,
  next: ClinicalPreservationScope,
  receipts: readonly ExactStructuredDecision[],
  commit = true
): boolean {
  if (
    previous === next ||
    previous.configuration !== next.configuration ||
    previous.jobId !== next.jobId ||
    previous.plan.policyId !== next.plan.policyId ||
    next.plan.jobSeed !== next.jobId ||
    (next.preparation.status !== "blocked" && next.plan !== previous.plan) ||
    next.plan.dispositionsReady
  )
    return false;
  const dispositions = next.plan.columns.filter(
    (c) => c.disposition.kind === "preserve-exact-pending"
  );
  if (
    dispositions.length !== receipts.length ||
    new Set(receipts.map((r) => r.columnIndex)).size !== receipts.length ||
    receipts.some(
      (r) =>
        !validateExactStructuredTreatment(previous, r) ||
        !dispositions.some(
          (c) =>
            c.columnIndex === r.columnIndex &&
            c.disposition.kind === "preserve-exact-pending" &&
            c.disposition.treatment === r.treatment
        )
    )
  )
    return false;
  if (commit) for (const receipt of receipts) scopes.set(receipt, next);
  return true;
}

/** Identity-only check at download time; evidence was revalidated when preparing. */
export function isExactStructuredReceiptCurrent(
  scope: ClinicalPreservationScope,
  receipt: ExactStructuredDecision
): boolean {
  return scopes.get(receipt) === scope;
}
