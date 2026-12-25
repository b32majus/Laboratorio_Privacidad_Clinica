/** A proposal, never an export permission. Apply only after one explicit
 * confirmation, preserving all explicit/group/identity/temporal decisions. */
import type { PrivacyPolicyId } from "../domain/job";
import { ageBandActionAllowed } from "./age-band.d026";
import { deriveExceptionInventory } from "./exception-inventory.d026";
import {
  exceptionTreatmentOptions,
  applyExceptionTreatment,
  type ExceptionTreatment,
} from "./exception-treatment.d026";
import { availableExactStructuredTreatment } from "./exact-clinical.d026";
import { deriveClinicalPreservationCandidates } from "./clinical-preservation.d026";
import type { ClinicalPreservationScope } from "./clinical-preservation-decision.d026";
import type { ExactClinicalTreatment } from "../review/text-exact-clinical.d026";
export type ClinicalRecommendation = {
  readonly index: number;
  readonly action: ExceptionTreatment | ExactClinicalTreatment | "preserve-clinical";
};
export function clinicalRecommendations(
  scope: ClinicalPreservationScope,
  excluded: ReadonlySet<number>,
  confirmed: ReadonlySet<number> = new Set()
): readonly ClinicalRecommendation[] {
  const { configuration, plan } = scope;
  const policy: PrivacyPolicyId = plan.policyId;
  const inventory = deriveExceptionInventory(configuration);
  if (!inventory.coverage.complete) return [];
  const options = exceptionTreatmentOptions(configuration);
  const scalars = deriveClinicalPreservationCandidates(configuration);
  const result: ClinicalRecommendation[] = [];
  // An explicit visit anchor is still required when birth dates are converted
  // to ages. Never guess one from a table with multiple event date columns.
  const careCount = inventory.columns.filter((c) => c.category === "care-date").length;
  const hasVisit = Object.values(configuration.dateRoles).includes("visit");
  for (const c of inventory.columns) {
    const index = c.columnIndex,
      col = configuration.columns[index];
    if (
      excluded.has(index) ||
      confirmed.has(index) ||
      col.actionLocked ||
      col.overridden ||
      col.actionSource === "explicit" ||
      configuration.groupClassifiedIndices.includes(index)
    )
      continue;
    if (scalars.columns[index]?.eligible) {
      result.push({ index, action: "preserve-clinical" });
      continue;
    }
    const exact =
      c.category === "age" || c.category === "care-date"
        ? availableExactStructuredTreatment(scope, index)
        : null;
    if (exact) {
      result.push({ index, action: exact });
      continue;
    }
    let preferred: ExceptionTreatment | undefined;
    switch (c.category) {
      case "patient-id":
        if (configuration.patientId.status === "resolved") preferred = "remove";
        break;
      case "patient-name":
      case "direct-contact":
      case "disposable-location":
        preferred = "remove";
        break;
      case "professional":
      case "center":
      case "locality":
      case "episode-id":
        preferred = "pseudonymize";
        break;
      case "clinical-service":
        preferred = options[index]?.includes("keep") ? "keep" : "process-as-text";
        break;
      case "clinical-text":
      case "free-text":
        preferred = "process-as-text";
        break;
      case "age":
        preferred = (["age-band-5", "age-band-10", "age-band-15", "age-band-20"] as const).find(
          (a) => ageBandActionAllowed(a, policy)
        );
        break;
      case "birth-date":
        preferred = ageBandActionAllowed("birth-year", policy)
          ? "birth-year"
          : hasVisit || careCount === 1
            ? "date-policy"
            : undefined;
        break;
      case "care-date": // Ambiguous anchor only matters for age-at-event; leave it explicit.
        if (hasVisit || careCount === 1 || policy === "strict") preferred = "date-policy";
        break;
    }
    if (preferred && options[index]?.includes(preferred) && ageBandActionAllowed(preferred, policy))
      result.push({ index, action: preferred });
  }
  return Object.freeze(result);
}
export function stageClinicalRecommendations(
  scope: ClinicalPreservationScope,
  choices: readonly ClinicalRecommendation[]
) {
  let configuration = scope.configuration;
  for (const item of choices) {
    if (
      item.action === "preserve-clinical" ||
      item.action === "exact-age" ||
      item.action === "exact-care-date"
    )
      continue;
    configuration = applyExceptionTreatment(configuration, item.index, item.action);
  }
  return configuration;
}

/** An in-memory preference only. No draft can authorize a transform or
 * survive a source, patient authority or purpose change. */
export type ClinicalReconfirmationChoice = {
  readonly index: number;
  readonly action: ExactClinicalTreatment | "preserve-clinical";
};
export function retainClinicalReconfirmationChoices(
  previous: ClinicalPreservationScope | null,
  next: ClinicalPreservationScope | null,
  choices: readonly ClinicalReconfirmationChoice[]
): readonly ClinicalReconfirmationChoice[] {
  if (
    !previous ||
    !next ||
    choices.length === 0 ||
    previous.jobId !== next.jobId ||
    previous.plan.policyId !== next.plan.policyId ||
    previous.configuration.grid !== next.configuration.grid ||
    previous.configuration.selectedPatientIdColumn !== next.configuration.selectedPatientIdColumn
  )
    return [];
  const prior = previous.configuration,
    current = next.configuration;
  const scalars = deriveClinicalPreservationCandidates(current);
  return Object.freeze(
    [...new Map(choices.map((c) => [c.index, c])).values()].filter((c) => {
      const a = prior.columns[c.index],
        b = current.columns[c.index];
      if (
        !a ||
        !b ||
        a.effectiveClass !== b.effectiveClass ||
        a.effectiveAction !== b.effectiveAction ||
        a.dateRole !== b.dateRole ||
        a.actionSource !== b.actionSource ||
        a.overridden !== b.overridden ||
        current.groupClassifiedIndices.includes(c.index)
      )
        return false;
      return c.action === "preserve-clinical"
        ? scalars.columns[c.index]?.eligible === true
        : availableExactStructuredTreatment(next, c.index) === c.action;
    })
  );
}
