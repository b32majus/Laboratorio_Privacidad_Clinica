import type { ResidualRiskReport } from "./residual-risk.d026";
import type { ClinicalCandidateAssessment } from "../structured/transformed-dataset";
/**
 * Pure model for the Privacy Gate step (Work Order T08 U3; SPEC §6).
 *
 * Everything derives factually from the frozen ReviewSession (the only
 * review authority, D-004) and the frozen Job; nothing is mutated. Only
 * what the session/job actually carries is derived: the low-confidence
 * candidate queue facts (T14 #18) come from the review authority's own
 * `getProgress` view (the marked detections and the pending list), so this
 * model re-derives nothing about session semantics.
 *
 * Batch facts (T17 #21 SD-9): for a `document-batch` job the per-item list,
 * its statuses and its failures are read from the JOB through the domain item
 * helpers (`batchItemStatus`/`batchFailedItems`) — the Job is the single
 * authority for batch state, never the active review session, which may be
 * absent. Structured surfaces (T18) still own their own later extensions and
 * are deliberately NOT improvised here.
 *
 * D-006: this model never produces a privacy score, a safe percentage, an
 * anonymity claim or certification wording — factual state only.
 */
import {
  batchFailureRemedy,
  batchActiveFailedItems,
  batchFailedItems,
  batchItemStatus,
  batchSafeSummaryReady,
  type BatchItemStatus,
  type Job,
} from "../domain/job";
import {
  type ReviewSession,
  canFinalize,
  getPendingDetections,
  getProgress,
} from "../review/review-domain";
import type { StructuredConfiguration, StructuredDateRole } from "../structured/configuration";
import type { ColumnClass } from "../structured/classification";
import type { StructuredTransformPlan } from "../structured/transform-plan";
import type { StructuredOutputPreparation } from "../structured/transformed-dataset";
import { localizeDomainErrorMessage } from "../presentation/domain-message-labels";
import {
  deriveOutputAuthorization,
  isConfidentialOutputAvailable,
} from "./output-authorization.d026";

/** One factual gate warning (kept-original entries and similar). */
export type PrivacyGateWarning = {
  readonly code: string;
  readonly message: string;
};

/**
 * One factual document-batch item (T17 #21 SD-9). `errorMessage` is present
 * exactly when the item failed; the item stays visible either way. The
 * recovery facts (#78) are present exactly when the failed item was
 * deliberately removed (`removed`) and/or its current typed failure was
 * acknowledged (`acknowledged`).
 */
export type PrivacyGateBatchItem = {
  readonly index: number;
  readonly name: string;
  readonly status: BatchItemStatus;
  /** The item's typed failure message; present exactly when `status` is `error`. */
  readonly errorMessage?: string;
  /** The item's typed failure code; present exactly when `status` is `error`. */
  readonly errorCode?: string;
  /** #78: present exactly when the item was deliberately removed from the batch. */
  readonly removed?: boolean;
  /** #78: present exactly when the current typed failure was acknowledged. */
  readonly acknowledged?: boolean;
};

/**
 * Factual aggregate of a document batch's per-item state (T17 #21 SD-9).
 * `pendingCount` counts non-error items whose review is not yet `completed`;
 * failed items are counted separately and never hidden. `failedCount` keeps
 * its accepted meaning — EVERY `error` item, including deliberately removed
 * ones (factual history, #78). `activeFailedCount` (#78) counts only the
 * failed items that are still active blockers (not deliberately removed);
 * the fail-closed batch copy is driven by THIS count.
 */
export type PrivacyGateBatchFacts = {
  readonly items: readonly PrivacyGateBatchItem[];
  readonly pendingCount: number;
  readonly completedCount: number;
  readonly failedCount: number;
  /** #78: failed items that are still active blockers (not removed). */
  readonly activeFailedCount: number;
};

/** One factual structured column disposition for the gate. */
export type PrivacyGateStructuredColumn = {
  readonly columnIndex: number;
  readonly header: string;
  readonly effectiveClass: ColumnClass;
  readonly dateRole: StructuredDateRole;
  readonly disposition:
    | "date-age"
    | "age-band"
    | "pseudonymize"
    | "generalize-entity"
    | "keep"
    | "preserve-clinical-pending"
    | "preserve-exact-pending"
    | "remove"
    | "study-id"
    | "reuse-study-id"
    | "free-text"
    | "unsupported";
};

/** Factual structured gate facts (HARDEN-01 WU-A); never a score. */
export type PrivacyGateStructuredFacts = {
  readonly columns: readonly PrivacyGateStructuredColumn[];
  readonly columnsRequiringReview: number;
  readonly blockingCount: number;
  readonly ready: boolean;
  readonly reasons: readonly string[];
};

/** Everything the structured gate needs, derived by the bridge. */
export type PrivacyGateStructuredInput = {
  readonly configuration: StructuredConfiguration;
  readonly plan: StructuredTransformPlan;
  readonly preparation: StructuredOutputPreparation;
};

/** The complete factual Privacy Gate view, derived in one pure pass. */
export type PrivacyGateView = {
  /** Privacy policy in effect for the job (D-007 vocabulary). */
  readonly policyId: Job["policyId"];
  /** Whether all mandatory review decisions are complete (fail-closed). */
  readonly complete: boolean;
  /** Mandatory decisions still pending (fail-closed export gate). */
  readonly pendingCount: number;
  /**
   * Aggregate decision counts over ALL detection types (accepted = the
   * proposed replacement was applied; modified = an edited replacement was
   * applied). These are neutral review-progress facts: they carry NO
   * direct/quasi-identifier classification claim (corrective C2; taxonomy
   * ownership stays with T11/T12).
   */
  readonly reviewedAccepted: number;
  readonly reviewedModified: number;
  /** Manual detections recorded in the session. */
  readonly manualDetections: number;
  /** Restored originals — each one also yields a kept-original warning. */
  readonly restoredCount: number;
  /**
   * Low-confidence candidate facts (T14 #18): the total number of detections
   * marked `lowConfidence === true` in the session, and how many of those are
   * still pending (mandatory decisions not yet recorded). Derived only from
   * the review authority's `getProgress` view; factual counts, never a score.
   */
  readonly lowConfidenceCount: number;
  readonly lowConfidencePendingCount: number;
  readonly warnings: readonly PrivacyGateWarning[];
  /** Job errors surfaced factually, exactly as the job carries them. */
  readonly errors: readonly Job["errors"][number][];
  /** Output availability facts as written by the state bridge (D-005). */
  readonly safeOutputReady: boolean;
  readonly residualRisk?: ResidualRiskReport;
  readonly candidateAssessment?: ClinicalCandidateAssessment;
  readonly confidentialAuditReady: boolean;
  /**
   * Batch item facts; `null` for single-document and text jobs, whose
   * existing fields keep their byte-unchanged semantics (T17 #21 SD-9).
   */
  readonly batch: PrivacyGateBatchFacts | null;
  /**
   * Structured facts (HARDEN-01 WU-A); `null` for text/document/batch jobs,
   * whose existing fields keep their byte-unchanged semantics.
   */
  readonly structured: PrivacyGateStructuredFacts | null;
};

/**
 * Explicit blocked message required while mandatory decisions are pending.
 * Status is always conveyed by this text, never by color alone.
 */
export function pendingDecisionMessage(count: number): string {
  return count === 1
    ? "La descarga segura está bloqueada mientras 1 decisión de revisión obligatoria está pendiente."
    : `La descarga segura está bloqueada mientras ${count} decisiones de revisión obligatorias están pendientes.`;
}

/**
 * Presentation-boundary Spanish rendering of the domain's factual batch
 * failure remedy ({@link batchFailureRemedy}). The domain helper stays the
 * single authority for WHICH remedy applies; only its exact end-user wording
 * is mapped here. An unrecognized remedy is passed through unchanged, so a
 * future domain remedy can never be silently dropped by this mapping.
 */
const BATCH_FAILURE_REMEDY_ES: Readonly<Record<string, string>> = Object.freeze({
  "Choose a supported Privacy Policy for the policy-blocked documents, and create a new job without the unreadable ones to continue.":
    "Elige una política de privacidad compatible para los documentos bloqueados por la política, y crea un nuevo trabajo sin los que no se pueden leer para continuar.",
  "Choose a supported Privacy Policy and start review again.":
    "Elige una política de privacidad compatible y comienza la revisión de nuevo.",
  "Create a new job without it to continue.": "Crea un nuevo trabajo sin él para continuar.",
  "Create a new job without them to continue.": "Crea un nuevo trabajo sin ellos para continuar.",
});

/**
 * Factual, fail-closed batch failure copy (T17 #21 SD-9, remedy copy corrected
 * by CORR-B): every ACTIVE failed file is named with its own typed item error
 * and a remedy that matches the failure semantics (see
 * {@link batchFailureRemedy}). Deliberately removed items (#78) are disposed
 * facts, not still-blocking failures, and are never named here. No
 * safety/anonymity claim, no hidden failure, and no instruction to remove a
 * healthy document that is merely blocked by the current policy.
 */
export function batchFailedItemsMessage(items: readonly PrivacyGateBatchItem[]): string {
  const failed = items.filter((item) => item.status === "error" && item.removed !== true);
  const detail = failed
    .map(
      (item) =>
        `"${item.name}"${
          item.errorMessage ? ` — ${localizeDomainErrorMessage(item.errorMessage)}` : ""
        }`
    )
    .join("; ");
  const subject =
    failed.length === 1
      ? "un documento del lote no se pudo procesar"
      : `${failed.length} documentos del lote no se pudieron procesar`;
  const remedyEnglish = batchFailureRemedy(
    failed.map((item) => item.errorCode).filter((code): code is string => code !== undefined)
  );
  const remedy = BATCH_FAILURE_REMEDY_ES[remedyEnglish] ?? remedyEnglish;
  return `La descarga segura está bloqueada porque ${subject}: ${detail}. ${remedy}`;
}

/**
 * Factual batch Safe-output availability copy (REC-07 #87; Cora correction
 * CORA-87-02). The only accepted batch Safe artifact is the Safe summary CSV
 * (`resumen-lote-seguro.csv`), so this copy reflects the SAME shared
 * readiness authority ({@link batchSafeSummaryReady}) that the batch Result
 * and the serializer consume — the retired claim that the specification
 * defines no batch Safe Output format is gone. Kept factual: no score, no
 * anonymity/certification wording (D-006).
 */
export function batchSafeSummaryAvailabilityMessage(ready: boolean): string {
  return ready
    ? "La salida segura de un lote de documentos es el CSV de resumen seguro (resumen-lote-seguro.csv); descárgalo en el paso Resultado cuando la revisión del lote esté completa."
    : "La salida segura de un lote de documentos todavía no está lista: completa la revisión del lote o resuelve cualquier error activo del lote antes de preparar el resumen seguro.";
}

/**
 * Factual batch Confidential Audit availability copy (REC-07 #89; corrected
 * by CORA-89-01). The accepted batch Confidential artifact is the
 * deliberate-confirmation TXT (`auditoria-confidencial-lote.txt`), authorized
 * by the ONE shared batch-Confidential availability authority
 * ({@link batchConfidentialAuditReady}) the batch Result and the bytes
 * authority consume, so this copy cannot contradict them. The one-time
 * deliberate warning/confirm interaction lives in the batch Result; the
 * Gate states availability facts only. Ordinary UI copy is Spanish-first
 * (HPD-11; CORR #89 Sp3): professional, factual Spanish with no score, no
 * anonymity/certification wording (D-006).
 */
export function batchConfidentialAuditAvailabilityMessage(ready: boolean): string {
  return ready
    ? "La Auditoría confidencial de un lote de documentos es el TXT de auditoría confidencial " +
        "del lote (auditoria-confidencial-lote.txt); prepáralo en el paso Resultado, detrás de " +
        "una confirmación explícita, cuando la revisión del lote esté completa."
    : "La Auditoría confidencial de un lote de documentos todavía no está lista: completa la " +
        "revisión del lote o resuelve cualquier error activo del lote antes de prepararla.";
}

/**
 * Derive the factual batch item facts from the JOB (T17 #21 SD-9). The domain
 * helpers are the single authority: `batchItemStatus` names each item's state
 * and `batchFailedItems` (fail-closed) supplies the failure details.
 */
export function deriveBatchFacts(job: Job): PrivacyGateBatchFacts {
  if (job.kind !== "document-batch" || job.source.type !== "files") {
    throw new Error(
      `deriveBatchFacts requires a document-batch job; job "${job.id}" is kind "${job.kind}".`
    );
  }
  const errorByIndex = new Map(
    batchFailedItems(job).map((item) => [item.index, item.error] as const)
  );
  const activeFailedCount = batchActiveFailedItems(job).length;
  const items = job.source.files.map((file, index) => {
    const status = batchItemStatus(job, index);
    const error = errorByIndex.get(index);
    return Object.freeze({
      index,
      name: file.name,
      status,
      ...(error === undefined
        ? {}
        : {
            errorMessage: error.message,
            errorCode: error.code,
            ...(file.itemDisposition === "removed" ? { removed: true } : {}),
            ...(file.itemAcknowledged === true ? { acknowledged: true } : {}),
          }),
    });
  });
  return Object.freeze({
    items: Object.freeze(items),
    pendingCount: items.filter((item) => item.status !== "error" && item.status !== "completed")
      .length,
    completedCount: items.filter((item) => item.status === "completed").length,
    failedCount: errorByIndex.size,
    activeFailedCount,
  });
}

/**
 * ONE shared factual batch-Confidential availability authority (REC-07 #89;
 * Cora correction CORA-89-01). This is the pure, DOM-free derivation beneath
 * the presentation surfaces that the Privacy Gate, the batch Result and the
 * batch Confidential bytes authority (`deriveBatchConfidentialAuditSections`)
 * ALL consume, so they can never disagree about the same artifact. Fail-closed;
 * it returns `true` ONLY when ALL of the accepted facts hold:
 *
 * 1. the accepted batch-ready prerequisite remains true
 *    ({@link batchSafeSummaryReady}: document-batch kind, authoritative
 *    review completeness, item-derived completeness, no active failed item);
 * 2. the current batch session authority exists (`sessionsByIndex` is the
 *    bridged per-item record — `null`/absent authority refuses);
 * 3. every completed (non-removed) item holds its exact current session,
 *    matched by original batch index, never by position or filename;
 * 4. every such session is still finalizable (`canFinalize` — a stale or
 *    re-opened review refuses);
 * 5. at least one auditable completed section exists (a batch whose every
 *    failed item was removed has NO Confidential audit to authorize);
 * 6. deliberately removed failures remain permitted only as bounded
 *    disposition history: they never need a session and never count as
 *    audited sections — no fabricated audit body is implied.
 *
 * This is NOT a second batch state machine and never reads the
 * `job.outputs.confidentialAuditReady` mirror (a mirror alone is never
 * authorization). It derives strictly from the Job's item facts and the
 * current per-item ReviewSession authority.
 */
export function batchConfidentialAuditReady(
  job: Job,
  sessionsByIndex: Readonly<Record<number, ReviewSession>> | null
): boolean {
  // 1. the accepted batch-ready prerequisite (shared with Safe readiness).
  if (!batchSafeSummaryReady(job)) return false;
  // 2. the current batch session authority must exist.
  if (sessionsByIndex === null) return false;
  const facts = deriveBatchFacts(job);
  let auditedSections = 0;
  for (let position = 0; position < facts.items.length; position += 1) {
    const item = facts.items[position];
    if (item.status === "completed") {
      // 3. the item's exact current session, by original batch index.
      const session = sessionsByIndex[position];
      // 4. the session must still be finalizable.
      if (session === undefined || !canFinalize(session)) return false;
      auditedSections += 1;
      continue;
    }
    // 6. only a deliberately removed failed item may remain unaudited;
    //    any other item state (active failure, pending work) refuses.
    if (item.status !== "error" || item.removed !== true) return false;
  }
  // 5. at least one auditable completed section.
  return auditedSections > 0;
}

/**
 * Derive the Privacy Gate view from the job + review session. Frozen result;
 * the session and job are never mutated.
 *
 * Signature (T17 #21 SD-9, corrected by CORA-89-01): for a `document-batch`
 * job, `review` is the active item's session or `null`, and `batchSessions`
 * is the bridged per-item session authority keyed by original batch index
 * (the same record the batch Result and the Confidential builder hold) —
 * keyed, because a ready batch may legitimately lack sessions at removed
 * items' indexes, so array positions could never name the right session.
 * The batch facts come from the Job, so the model never breaks when the
 * authority is `null`. Single-document and text jobs keep the exact
 * previous derivation.
 */
export function derivePrivacyGateView(
  job: Job,
  review: ReviewSession | null,
  batchSessions: Readonly<Record<number, ReviewSession>> | null = null,
  structured: PrivacyGateStructuredInput | null = null
): PrivacyGateView {
  if (job.kind === "structured") {
    if (structured === null) {
      throw new Error(
        `derivePrivacyGateView requires the structured configuration for job "${job.id}".`
      );
    }
    return deriveStructuredView(job, structured);
  }
  if (job.kind === "document-batch") {
    return deriveBatchView(job, review, batchSessions);
  }
  if (review === null) {
    throw new Error(
      `derivePrivacyGateView requires a review session for job "${job.id}" of kind "${job.kind}".`
    );
  }
  return deriveSingleView(job, review);
}

/**
 * Structured gate view (HARDEN-01 WU-A): exact dispositions and the fail-closed
 * block reasons of the reviewed configuration, plus the output availability the
 * bridge derived from the same preparation. No detection counts are fabricated.
 */
function deriveStructuredView(job: Job, input: PrivacyGateStructuredInput): PrivacyGateView {
  const { configuration, plan, preparation } = input;
  const authorization = deriveOutputAuthorization(job, {
    kind: "structured",
    configuration,
    plan,
    preparation,
  });
  const unresolved = configuration.columnsRequiringReview.filter(
    (i) =>
      !["preserve-clinical-pending", "preserve-exact-pending"].includes(
        plan.columns[i]?.disposition.kind ?? ""
      )
  );
  const columns: readonly PrivacyGateStructuredColumn[] = Object.freeze(
    plan.columns.map((column) =>
      Object.freeze({
        columnIndex: column.columnIndex,
        header: column.header,
        effectiveClass: column.effectiveClass,
        dateRole: column.dateRole,
        disposition: column.disposition.kind,
      })
    )
  );
  return Object.freeze({
    policyId: job.policyId,
    complete: authorization.reviewComplete,
    pendingCount: unresolved.length,
    reviewedAccepted: 0,
    reviewedModified: 0,
    manualDetections: 0,
    restoredCount: 0,
    lowConfidenceCount: 0,
    lowConfidencePendingCount: 0,
    warnings: Object.freeze([]),
    errors: job.errors,
    safeOutputReady: authorization.authorized,
    ...(authorization.residualRisk ? { residualRisk: authorization.residualRisk } : {}),
    ...(authorization.candidateAssessment
      ? { candidateAssessment: authorization.candidateAssessment }
      : {}),

    confidentialAuditReady: isConfidentialOutputAvailable(job, {
      kind: "structured",
      configuration,
      plan,
      preparation,
    }),
    batch: null,
    structured: Object.freeze({
      columns,
      columnsRequiringReview: unresolved.length,
      blockingCount: authorization.authorized ? 0 : plan.blockingColumns.length,
      ready: authorization.authorized,
      reasons: preparation.reasons.length
        ? preparation.reasons
        : authorization.authorized
          ? []
          : ["La comprobación de privacidad requiere resolver hallazgos del resultado."],
    }),
  });
}

/** Single-document and text derivation; byte-unchanged semantics (SD-9). */
function deriveSingleView(job: Job, review: ReviewSession): PrivacyGateView {
  const progress = getProgress(review);
  const pending = getPendingDetections(review);
  const complete = canFinalize(review);
  const authorization =
    job.kind === "text" || job.kind === "document"
      ? deriveOutputAuthorization(job, { kind: job.kind, review })
      : null;

  // Restored is a legitimate completed decision, never correspondence
  // leakage; each restored detection stays factually visible (SPEC §4).
  const warnings: readonly PrivacyGateWarning[] = Object.freeze(
    progress.restoredDetections.map((detection) =>
      Object.freeze({
        code: "kept-original",
        message: `Original conservado — ${detection.type}: el texto original se conservó deliberadamente por decisión del revisor (restaurado).`,
      })
    )
  );

  return Object.freeze({
    policyId: job.policyId,
    complete,
    pendingCount: pending.length,
    reviewedAccepted: progress.accepted,
    reviewedModified: progress.modified,
    manualDetections: progress.manual,
    restoredCount: progress.restored,
    lowConfidenceCount: progress.lowConfidence,
    lowConfidencePendingCount: pending.filter((detection) => detection.lowConfidence === true)
      .length,
    warnings,
    errors: job.errors,
    safeOutputReady: authorization?.authorized ?? job.outputs.safeOutputReady,
    ...(authorization?.residualRisk ? { residualRisk: authorization.residualRisk } : {}),
    confidentialAuditReady:
      job.kind === "text" || job.kind === "document"
        ? isConfidentialOutputAvailable(job, { kind: job.kind, review })
        : job.outputs.confidentialAuditReady,
    batch: null,
    structured: null,
  });
}

/** Aggregate neutral review facts over EVERY available batch session. */
type BatchSessionFacts = {
  readonly accepted: number;
  readonly modified: number;
  readonly manual: number;
  readonly restored: number;
  readonly lowConfidence: number;
  readonly lowConfidencePending: number;
  readonly warnings: readonly PrivacyGateWarning[];
};

/**
 * Aggregate the neutral per-detection facts of all available batch sessions
 * (T17 #21 CORR-B). A batch has one ReviewSession per document, so batch-wide
 * facts — in particular the restored-original warnings — must come from the
 * COMPLETE set, never from the currently selected document alone. The active
 * document is navigation state, not batch-wide privacy authority.
 */
function aggregateBatchSessions(sessions: readonly ReviewSession[]): BatchSessionFacts {
  let accepted = 0;
  let modified = 0;
  let manual = 0;
  let restored = 0;
  let lowConfidence = 0;
  let lowConfidencePending = 0;
  const warnings: PrivacyGateWarning[] = [];
  for (const session of sessions) {
    const progress = getProgress(session);
    accepted += progress.accepted;
    modified += progress.modified;
    manual += progress.manual;
    restored += progress.restored;
    lowConfidence += progress.lowConfidence;
    for (const detection of progress.restoredDetections) {
      warnings.push(
        Object.freeze({
          code: "kept-original",
          message: `Original conservado — ${detection.type}: el texto original se conservó deliberadamente por decisión del revisor (restaurado).`,
        })
      );
    }
    for (const detection of getPendingDetections(session)) {
      if (detection.lowConfidence === true) lowConfidencePending += 1;
    }
  }
  return {
    accepted,
    modified,
    manual,
    restored,
    lowConfidence,
    lowConfidencePending,
    warnings: Object.freeze(warnings),
  };
}

/**
 * Document-batch derivation (T17 #21 SD-9, corrected by CORR-B, CORA-87-02
 * and CORA-89-01): the Safe-output availability comes from the ONE shared
 * Safe-summary readiness authority ({@link batchSafeSummaryReady}), and the
 * batch Confidential availability comes from the ONE shared
 * batch-Confidential availability authority ({@link batchConfidentialAuditReady})
 * — the same derivation the batch Result and the Confidential builder
 * consume, so the gate can never contradict them about the same artifact.
 * The batch item facts come from the Job's items. The review facts (counts +
 * restored-original warnings) are aggregated over EVERY available
 * per-document ReviewSession, never the ACTIVE one alone: the selected
 * document is navigation state, not batch-wide privacy authority, so a
 * restored decision in a non-active document stays visible (CORR-B).
 */
function deriveBatchView(
  job: Job,
  review: ReviewSession | null,
  batchSessions: Readonly<Record<number, ReviewSession>> | null
): PrivacyGateView {
  const batch = deriveBatchFacts(job);
  // Prefer the complete set; fall back to the active session for callers that
  // only hold one (keeps the model usable without inventing session state).
  const available = Object.values(batchSessions ?? {});
  const sessions = available.length > 0 ? available : review === null ? [] : [review];
  const aggregate = aggregateBatchSessions(sessions);

  return Object.freeze({
    policyId: job.policyId,
    complete: job.review.complete,
    pendingCount: batch.pendingCount,
    reviewedAccepted: aggregate.accepted,
    reviewedModified: aggregate.modified,
    manualDetections: aggregate.manual,
    restoredCount: aggregate.restored,
    lowConfidenceCount: aggregate.lowConfidence,
    lowConfidencePendingCount: aggregate.lowConfidencePending,
    warnings: aggregate.warnings,
    errors: job.errors,
    // CORA-87-02: the gate reflects the ONE shared Safe-summary readiness
    // authority, never a competing/mirror flag, so it cannot disagree with
    // the batch Result or the serializer about the same artifact.
    safeOutputReady: batchSafeSummaryReady(job),
    // CORA-89-01: the batch Confidential Audit availability is the ONE shared
    // batch-Confidential availability authority (batch-ready prerequisite +
    // exact current finalizable per-item session set + at least one audited
    // section), the same derivation the batch Result and the Confidential
    // bytes authority consume — so a ready Job with missing/non-finalizable
    // session authority is unavailable EVERYWHERE, and a stale job-side
    // mirror can never make the Gate contradict the Result or the builder.
    confidentialAuditReady: batchConfidentialAuditReady(job, batchSessions),
    batch,
    structured: null,
  });
}
