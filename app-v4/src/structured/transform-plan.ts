import {
  validateExactStructuredTreatment,
  type ExactStructuredDecision,
} from "./exact-clinical.d026";
import type { ExactClinicalTreatment } from "../review/text-exact-clinical.d026";
import {
  validatedClinicalPreservationMembers,
  type ClinicalPreservationScope,
  type ClinicalPreservationDecision,
} from "./clinical-preservation-decision.d026";
/**
 * Structured transformation plan (HARDEN-01 WU-A, issue #47 §A / BATCH-003;
 * REC-03 WU-B D-021 Class→Action authority).
 *
 * The plan is the SINGLE bridge between the reviewed structured configuration
 * and any productive transformation. It is pure and frozen, and it is the only
 * thing a consumer needs to know exactly what will happen to each column.
 * It consumes the configuration's effective productive Action directly —
 * never a re-derived class mapping — so Class and Action stay separate facts
 * end to end.
 *
 * Hard rules (HARDEN-01 decision, 2026-09-30; REC-03 WU-A/WU-B D-021):
 *  - `study-id` is the ONLY disposition of the explicitly selected patient-ID
 *    column: it takes precedence over any other rule, including a date role,
 *    and it is the ONLY column that ever receives that disposition (never
 *    auto-selected).
 *  - `date-policy` is the ONLY thing that activates T19, and only together
 *    with an explicit `visit`/`birth` role; anything else never does.
 *  - `pseudonymize` activates deterministic column-local `QID_###`
 *    tokenization (blanks preserved, mapping Confidential-only); it is
 *    available ONLY as the center/ward proposal or as a bounded explicit
 *    choice on a non-date, non-patient-ID quasi-identifier.
 *  - `process-as-text` activates the productive text-engine path (REC-03
 *    WU-C): each non-blank cell owns a ReviewSession and Safe reads canonical
 *    `getFinalText`. The disposition itself is structurally ready; per-cell
 *    review/failure readiness is checked separately by the dataset builder
 *    (like date/age review outcomes).
 *  - `keep` preserves; `remove` drops the column from the Safe artifact.
 *  - `review-required` (unknown, or a quasi-identifier with no bounded
 *    explicit action) BLOCKS export fail-closed. There is no productive
 *    `generalize` operator for non-date columns and no `codify` user-facing
 *    action: the `generalize-without-operator` reason names exactly that
 *    blocked quasi state, and `unknown-review-required` names the blocked
 *    unknown state.
 *
 * The plan carries NO sensitive cell values: it is structural only.
 */
import type { ColumnClass } from "./classification";
import type {
  StructuredAction,
  StructuredConfiguration,
  StructuredDateRole,
} from "./configuration";
import { resolveStructuredDateAgePolicy, type StructuredDateColumnRole } from "./date-age-policy";
import type { PrivacyPolicyId } from "../domain/job";
import { ageBandActionAllowed, type AgeBandWidth } from "./age-band.d026";
import { deriveExceptionInventory } from "./exception-inventory.d026";
import { manualKeepKind, manualKeepConfirmed } from "./manual-keep-confirmation.d026";
import { serviceKeepEligible } from "./exception-treatment.d026";

/** Why a column cannot be exported safely. */
export type StructuredUnsupportedReason =
  | "unknown-review-required"
  | "generalize-without-operator"
  | "unsupported-action"
  | "clinical-treatment-required"
  | "manual-keep-confirmation-required";

/** The exact disposition of one column in the productive pipeline. */
export type StructuredColumnDisposition =
  | {
      readonly kind: "date-age";
      readonly role: StructuredDateColumnRole;
      readonly precision?: "year";
      readonly independent?: true;
    }
  | { readonly kind: "study-id" }
  | { readonly kind: "reuse-study-id"; readonly primaryColumnIndex: number }
  | { readonly kind: "pseudonymize"; readonly prefix?: "MED" | "CENTRO" | "CIUDAD" }
  | { readonly kind: "generalize-entity"; readonly category: "center" | "locality" }
  | { readonly kind: "free-text" }
  | { readonly kind: "keep" }
  | { readonly kind: "preserve-clinical-pending"; readonly schemaId: string }
  | { readonly kind: "preserve-exact-pending"; readonly treatment: ExactClinicalTreatment }
  | { readonly kind: "remove" }
  | { readonly kind: "age-band"; readonly width: AgeBandWidth }
  | { readonly kind: "unsupported"; readonly reason: StructuredUnsupportedReason };

/** One resolved column in the plan. */
export type StructuredTransformPlanColumn = {
  readonly columnIndex: number;
  readonly header: string;
  readonly effectiveClass: ColumnClass;
  readonly effectiveAction: StructuredAction;
  readonly dateRole: StructuredDateRole;
  readonly disposition: StructuredColumnDisposition;
};

/** Options required to resolve the plan (both come from the frozen Job). */
export type StructuredTransformPlanOptions = {
  readonly policyId: PrivacyPolicyId;
  readonly jobSeed: string;
  readonly exactClinical?: {
    readonly scope: ClinicalPreservationScope;
    readonly decisions: readonly ExactStructuredDecision[];
  };
  readonly clinicalPreservation?: {
    readonly scope: ClinicalPreservationScope;
    readonly decision: ClinicalPreservationDecision;
  };
};

/** Frozen, structural transformation plan for one structured job. */
export type StructuredTransformPlan = {
  readonly policyId: PrivacyPolicyId;
  readonly jobSeed: string;
  readonly patientIdColumn: string | null;
  readonly columns: readonly StructuredTransformPlanColumn[];
  /** Column indices with an `unsupported` disposition (export blockers). */
  readonly blockingColumns: readonly number[];
  /** True when the resolved policy shifts visit dates per patient. */
  readonly requiresPatientIdForShift: boolean;
  /** True when that policy requires a patient-ID column that is not selected. */
  readonly missingPatientId: boolean;
  /**
   * Structural readiness: every column has an exportable disposition and the
   * patient-ID authority is present when the policy needs it. Per-cell
   * date/age review outcomes are checked separately by the dataset builder.
   */
  readonly dispositionsReady: boolean;
};

function dispositionFor(
  effectiveAction: StructuredAction,
  effectiveClass: ColumnClass,
  role: StructuredDateRole
): StructuredColumnDisposition {
  // D-021 precedence, consumed verbatim from the configuration authority:
  // locked derived actions win, productive bounded choices execute, and
  // `review-required` blocks with the exact reason for its class.
  switch (effectiveAction) {
    case "study-id":
      return { kind: "study-id" };
    case "reuse-study-id":
      return { kind: "unsupported", reason: "unsupported-action" };
    case "birth-year":
    case "care-year":
    case "care-date-policy":
      return { kind: "unsupported", reason: "unsupported-action" };
    case "date-policy":
      if (role === "visit") return { kind: "date-age", role: "visit-date" };
      if (role === "birth") return { kind: "date-age", role: "birth-date" };
      return { kind: "unsupported", reason: "unsupported-action" };
    case "remove":
      return { kind: "remove" };
    case "keep":
      return { kind: "keep" };
    case "pseudonymize":
      return { kind: "pseudonymize" };
    case "pseudonymize-entity":
      return { kind: "unsupported", reason: "unsupported-action" };
    case "generalize-entity":
      return { kind: "unsupported", reason: "unsupported-action" };
    case "age-band-5":
    case "age-band-10":
    case "age-band-15":
    case "age-band-20":
      return { kind: "age-band", width: Number(effectiveAction.slice(9)) as AgeBandWidth };
    case "process-as-text":
      return { kind: "free-text" };
    case "review-required":
      return {
        kind: "unsupported",
        reason:
          effectiveClass === "unknown" ? "unknown-review-required" : "generalize-without-operator",
      };
  }
}

/**
 * Build the frozen transformation plan of a reviewed configuration.
 *
 * Fails closed with the typed T19 `StructuredDateAgePolicyError` for an unknown
 * policy id; the plan itself never guesses a policy.
 */
const planSources = new WeakMap<StructuredTransformPlan, StructuredConfiguration>();
export function isCanonicalStructuredPlan(
  configuration: StructuredConfiguration,
  plan: StructuredTransformPlan
): boolean {
  return planSources.get(plan) === configuration;
}

export function buildStructuredTransformPlan(
  configuration: StructuredConfiguration,
  options: StructuredTransformPlanOptions
): StructuredTransformPlan {
  if (typeof options.jobSeed !== "string" || options.jobSeed.trim().length === 0) {
    throw new Error(
      "buildStructuredTransformPlan requires a non-empty deterministic job seed; failing closed."
    );
  }
  const profile = resolveStructuredDateAgePolicy(options.policyId);

  const receipt = options.clinicalPreservation;
  const members =
    receipt === undefined
      ? null
      : validatedClinicalPreservationMembers(receipt.scope, receipt.decision);
  if (
    receipt !== undefined &&
    (members === null ||
      receipt.scope.configuration !== configuration ||
      receipt.scope.jobId !== options.jobSeed ||
      receipt.scope.plan.policyId !== options.policyId)
  )
    throw new Error("La conservación clínica no corresponde a la configuración vigente.");
  const exact = new Map<number, ExactClinicalTreatment>();
  if (options.exactClinical) {
    const { scope, decisions } = options.exactClinical;
    if (
      scope.configuration !== configuration ||
      scope.jobId !== options.jobSeed ||
      scope.plan.policyId !== options.policyId
    )
      throw new Error("La decisión clínica exacta no corresponde a la configuración vigente.");
    for (const r of decisions) {
      if (
        !validateExactStructuredTreatment(scope, r) ||
        exact.has(r.columnIndex) ||
        members?.has(r.columnIndex)
      )
        throw new Error("Decisión clínica exacta no válida.");
      exact.set(r.columnIndex, r.treatment);
    }
  }
  const inventory = deriveExceptionInventory(configuration);
  const entityPrefixes = ["MED", "CENTRO", "CIUDAD"] as const;
  const columns: StructuredTransformPlanColumn[] = configuration.columns.map((column) => ({
    columnIndex: column.columnIndex,
    header: column.header,
    effectiveClass: column.effectiveClass,
    effectiveAction: column.effectiveAction,
    dateRole: column.dateRole,
    disposition: exact.has(column.columnIndex)
      ? Object.freeze({
          kind: "preserve-exact-pending" as const,
          treatment: exact.get(column.columnIndex)!,
        })
      : members?.has(column.columnIndex)
        ? Object.freeze({
            kind: "preserve-clinical-pending" as const,
            schemaId: members.get(column.columnIndex)!,
          })
        : column.effectiveAction === "care-year" || column.effectiveAction === "care-date-policy"
          ? inventory.coverage.complete &&
            inventory.columns[column.columnIndex]?.category === "care-date" &&
            column.effectiveClass === "quasi-identifier" &&
            !column.actionLocked &&
            !configuration.groupClassifiedIndices.includes(column.columnIndex) &&
            ageBandActionAllowed(column.effectiveAction, options.policyId)
            ? {
                kind: "date-age",
                role: "visit-date",
                independent: true,
                ...(column.effectiveAction === "care-year" ? { precision: "year" as const } : {}),
              }
            : { kind: "unsupported", reason: "unsupported-action" }
          : column.effectiveAction === "birth-year"
            ? inventory.coverage.complete &&
              inventory.columns[column.columnIndex]?.category === "birth-date" &&
              column.effectiveClass === "quasi-identifier" &&
              !column.actionLocked &&
              !configuration.groupClassifiedIndices.includes(column.columnIndex) &&
              ageBandActionAllowed("birth-year", options.policyId)
              ? { kind: "date-age", role: "birth-date", precision: "year" }
              : { kind: "unsupported", reason: "unsupported-action" }
            : column.effectiveAction === "generalize-entity"
              ? column.effectiveClass === "quasi-identifier" &&
                !configuration.groupClassifiedIndices.includes(column.columnIndex) &&
                column.dateRole === "none" &&
                (configuration.patientId.status !== "resolved" ||
                  configuration.patientId.columnIndex !== column.columnIndex) &&
                inventory.coverage.complete &&
                ["center", "locality"].includes(
                  inventory.columns[column.columnIndex]?.category ?? ""
                )
                ? {
                    kind: "generalize-entity",
                    category: inventory.columns[column.columnIndex].category as
                      "center" | "locality",
                  }
                : { kind: "unsupported", reason: "unsupported-action" }
              : column.effectiveAction === "pseudonymize-entity"
                ? inventory.coverage.complete &&
                  ["professional", "center", "locality"].includes(
                    inventory.columns[column.columnIndex]?.category ?? ""
                  )
                  ? {
                      kind: "pseudonymize",
                      prefix:
                        entityPrefixes[
                          ["professional", "center", "locality"].indexOf(
                            inventory.columns[column.columnIndex].category
                          )
                        ],
                    }
                  : { kind: "unsupported", reason: "unsupported-action" }
                : column.effectiveAction === "reuse-study-id" &&
                    configuration.patientId.status === "resolved"
                  ? {
                      kind: "reuse-study-id",
                      primaryColumnIndex: configuration.patientId.columnIndex,
                    }
                  : dispositionFor(column.effectiveAction, column.effectiveClass, column.dateRole),
  }));

  // Classification is not a review receipt. A raw KEEP of arbitrary text
  // that requires local review cannot enter a productive output, including
  // from the advanced class/action selector.
  for (const column of columns) {
    const record = inventory.columns[column.columnIndex];
    const state = configuration.columns[column.columnIndex];
    const kind = column.disposition.kind;
    // A proposed removal of a doubtful column is not an explicit decision.
    // In particular a mixed measurement/identifier column must not silently
    // lose its valid clinical values through the legacy identifier default.
    if (
      record?.category === "uncertain" &&
      kind === "remove" &&
      state.actionSource === "proposed" &&
      !state.overridden
    ) {
      columns[column.columnIndex] = {
        ...column,
        disposition: { kind: "unsupported", reason: "clinical-treatment-required" },
      };
      continue;
    }
    if (kind === "study-id" || kind === "remove" || kind === "unsupported") continue;
    if (
      kind === "keep" &&
      manualKeepKind(configuration, column.columnIndex, record) !== null &&
      !manualKeepConfirmed(configuration, column.columnIndex, {
        jobId: options.jobSeed,
        policyId: options.policyId,
      })
    ) {
      columns[column.columnIndex] = {
        ...column,
        disposition: { kind: "unsupported", reason: "manual-keep-confirmation-required" },
      };
      continue;
    }
    if (
      (kind === "keep" && state.requiresReview) ||
      (record?.category === "clinical-text" &&
        kind === "keep" &&
        record.reasons.includes("content-signal-in-clinical-column")) ||
      (record?.category === "clinical-service" &&
        kind !== "free-text" &&
        !(kind === "keep" && serviceKeepEligible(configuration, column.columnIndex))) ||
      (record?.category === "disposable-location" &&
        state.actionSource === "proposed" &&
        !state.overridden)
    ) {
      columns[column.columnIndex] = {
        ...column,
        disposition: { kind: "unsupported", reason: "clinical-treatment-required" },
      };
    }
  }

  const blockingColumns = columns
    .filter(
      (column) =>
        column.disposition.kind === "unsupported" ||
        column.disposition.kind === "preserve-clinical-pending" ||
        column.disposition.kind === "preserve-exact-pending" ||
        (column.disposition.kind === "age-band" &&
          !ageBandActionAllowed(`age-band-${column.disposition.width}`, options.policyId))
    )
    .map((column) => column.columnIndex);

  const requiresPatientIdForShift = profile.actions["visit-date"].kind === "shift-per-patient";
  const patientIdColumn =
    configuration.patientId.status === "resolved" ? configuration.patientId.column : null;
  const missingPatientId = requiresPatientIdForShift && patientIdColumn === null;

  const result = Object.freeze({
    policyId: profile.policyId,
    jobSeed: options.jobSeed,
    patientIdColumn,
    columns: Object.freeze(
      columns.map((c) => Object.freeze({ ...c, disposition: Object.freeze(c.disposition) }))
    ),
    blockingColumns: Object.freeze(blockingColumns),
    requiresPatientIdForShift,
    missingPatientId,
    dispositionsReady:
      blockingColumns.length === 0 &&
      !missingPatientId &&
      configuration.patientId.status !== "selection-error",
  });
  planSources.set(result, configuration);
  return result;
}
