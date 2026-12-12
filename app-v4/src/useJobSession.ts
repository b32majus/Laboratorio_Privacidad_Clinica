import { deriveExceptionInventory } from "./structured/exception-inventory.d026";
import {
  manualKeepKind,
  pendingManualKeeps,
  confirmManualKeeps,
  transferManualKeeps,
  type ManualKeepKind,
} from "./structured/manual-keep-confirmation.d026";
import {
  clinicalRecommendations,
  stageClinicalRecommendations,
  retainClinicalReconfirmationChoices,
  type ClinicalReconfirmationChoice,
} from "./structured/clinical-recommendations.d026";
import { assessTextResidualRisk } from "./privacy-gate/residual-risk.d026";
import {
  bindBatchOutputAvailability,
  type BatchSessions,
} from "./privacy-gate/batch-authorization.d026";
import { adjudicateTextFalsePositive } from "./review/text-false-positive.d026";
import {
  confirmExactStructuredTreatment,
  validateExactStructuredTreatment,
  transferExactStructuredTreatments,
  revokeExactStructuredTreatment,
  type ExactStructuredDecision,
} from "./structured/exact-clinical.d026";
import {
  confirmExactTextTreatment,
  type ExactClinicalTreatment,
} from "./review/text-exact-clinical.d026";
import {
  confirmClinicalPreservationDecision,
  currentClinicalPreservationDecision,
  revokeClinicalPreservationDecision,
  transferClinicalPreservationDecision,
  type ClinicalPreservationScope,
  type ClinicalPreservationDecision,
} from "./structured/clinical-preservation-decision.d026";
import {
  confirmTextIdentityGroup,
  confirmReferenceIdentityPlan,
  type ReferenceKind,
  type ReferenceIdentityPlan,
  undoTextIdentityGroup,
  assertTextIdentityDecisionAllowed,
  assertTextIdentityManualAllowed,
  type TextIdentityInput,
} from "./review/text-identity.d026";
import {
  confirmDirectDeletions,
  confirmSelectedTextProposals,
  type SelectedProposalAction,
} from "./review/text-exceptions.d026";
import { confirmTextAgeBand } from "./review/text-age.d026";
import {
  confirmTextLocationTreatment,
  type TextLocationTreatment,
} from "./review/text-location.d026";
import type { AgeBandWidth } from "./engine/age-operator";
import { ageBandActionAllowed } from "./structured/age-band.d026";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  type BatchItemProcessing,
  type DecisionExtras,
  type ExplicitDecisionStatus,
  type ManualDetectionInput,
  type ReviewSession,
  addManualDetection,
  applyDecision,
  canFinalize,
  processBatchItem,
  startReviewSessionAsync,
  withNarrativeDeletionMarker,
  withNarrativeVisitNumbering,
} from "./review/review-domain";
import {
  type BatchItemReadOutcome,
  type FlowStep,
  type Job,
  type JobInput,
  type JobSourceFile,
  type PrivacyPolicyId,
  type ProcessingFailure,
  acknowledgeBatchItemError,
  advanceStep,
  batchItemStatus,
  batchReviewComplete,
  beginBatchItemRetry,
  beginItemProcessing,
  beginItemRead,
  beginProcessing,
  beginStructuredCellProcessing,
  completeProcessing,
  createJob,
  failProcessing,
  goToStep,
  isBatchItemRetryable,
  recordItemFailed,
  recordItemProcessed,
  recordItemRead,
  recordItemReviewCompletion,
  removeBatchItem,
  setPolicy,
  withReviewState,
} from "./domain/job";
import type { EngineLoader } from "./engine/engine-seam";
import {
  createInitialProcessingContext,
  promoteToSharedContext,
} from "./engine/initial-processing-context";
import { createDefaultEngineLoader } from "./engine/production-engine";
import type { ProcessingContext } from "./engine/types";
import { classifyProcessingFailure } from "./processing-outcome";
import {
  applyStructuredBulkActions as applyStructuredBulkActionsConfig,
  applyStructuredBulkClasses as applyStructuredBulkClassesConfig,
  createStructuredConfiguration,
  overrideColumnAction as overrideColumnActionConfig,
  overrideColumnClass,
  selectPatientIdColumn,
  setStructuredDateRole as setStructuredDateRoleConfig,
  undoStructuredBulkClasses as undoStructuredBulkClassesConfig,
  type StructuredAction,
  type StructuredBulkAction,
  type StructuredBulkClassUndoEntry,
  type StructuredConfiguration,
  type StructuredDateRole,
} from "./structured/configuration";
import type { ColumnClass } from "./structured/classification";
import {
  applyExceptionTreatment,
  applyBulkExceptionTreatment,
  type ExceptionTreatment,
} from "./structured/exception-treatment.d026";
import {
  createEmptyFreeTextState,
  enumerateFreeTextCells,
  isFreeTextCellSetCurrent,
  processStructuredFreeTextCells,
  replaceFreeTextCellSession,
  type StructuredFreeTextState,
} from "./structured/free-text";

/** Navigation only: a completed cell never decides the next cell. Prefer actual
 * pending decisions, then other unresolved cells, in row-major cyclic order. */
function nextStructuredReviewCell(state: StructuredFreeTextState, after: number): number | null {
  const positions = state.cells.map((_, i) => i).filter((i) => i !== after);
  const ordered = [...positions.filter((i) => i > after), ...positions.filter((i) => i < after)];
  const pending = ordered.find((i) => {
    const c = state.cells[i];
    return c.ok && !canFinalize(c.session);
  });
  if (pending !== undefined) return pending;
  return (
    ordered.find((i) => {
      const c = state.cells[i];
      return !c.ok || !assessTextResidualRisk(c.session, state.policyId).checksPassed;
    }) ?? null
  );
}
function completedCellTarget(
  previous: ReviewSession,
  updated: ReviewSession,
  state: StructuredFreeTextState,
  position: number
): number {
  if (!canFinalize(updated) || !assessTextResidualRisk(updated, state.policyId).checksPassed)
    return position;
  if (canFinalize(previous) && assessTextResidualRisk(previous, state.policyId).checksPassed)
    return position;
  return nextStructuredReviewCell(state, position) ?? position;
}

import {
  createDefaultStructuredOutputOptions,
  resolveStudyIdPrefix,
  setAddVisitNumber,
  type StructuredOutputOptions,
  type StudyIdPrefixResolution,
} from "./structured/output-options";
import type { StructuredGrid } from "./structured/grid";
import {
  buildStructuredTransformPlan,
  type StructuredTransformPlan,
} from "./structured/transform-plan";
import {
  prepareStructuredOutput,
  activateClinicalCandidate,
  type StructuredOutputPreparation,
} from "./structured/transformed-dataset";
import {
  bindSingleOutputAvailability,
  bindStructuredOutputAvailability,
} from "./privacy-gate/output-authorization.d026";

/**
 * State bridge between the React shell and the pure domain models (SPEC §3).
 *
 * The frozen Job and the frozen ReviewSession are DOMAIN state held here —
 * the review session is never React-local UI state, so navigating between
 * steps or re-rendering the workspace can never mutate or certify review
 * progress. Transient UI state (focus, drafts, filters, selection) stays in
 * the components.
 *
 * `decide` and `addManual` throw synchronously (typed domain errors) so the
 * caller can surface fail-closed messages; state is only written when the
 * domain transition succeeded. Errors thrown inside a state updater would be
 * swallowed by React, so the current state is read through a ref and the
 * updater is replaced by a direct, atomic setState of the computed result.
 *
 * Review installation (T15 #19): {@link startReview} is the ONLY export that
 * installs a ReviewSession from a job, and it always records a processing
 * outcome in the same flow. There is deliberately no way for the shell to
 * install a session without marking the attempt as `succeeded` or `failed`,
 * so a failed attempt can never be mistaken for "not processed yet".
 *
 * Document batch (T17 #21 WU-B): a batch has no single session. Review is per
 * item, so the bridge holds one ReviewSession per successful item plus the
 * currently viewed index ({@link BatchReviewState}). All batch state changes
 * are atomic writes; navigating between documents only changes the viewed
 * index and NEVER touches a job status or a session (FUNC-002, SD-5).
 */
type BatchReviewState = {
  readonly sessions: Readonly<Record<number, ReviewSession>>;
  readonly activeIndex: number | null;
  /**
   * Batch failure recovery (#78, REC-06): the final carried shared
   * {@link ProcessingContext} of the batch attempt (the promoted context of
   * the last successful item, or the policy-owned initial context when no
   * item succeeded). It is the context a contextual in-place retry MUST run
   * with, so the retried document stays consistent with the already-processed
   * documents (same original → same pseudonym, next free counter, job-scoped
   * date shift). Job-scoped bridge state, dropped exactly where `batch` is
   * dropped (`create`, `clear`, `updatePolicy`); NEVER exposed to components.
   */
  readonly sharedContext: ProcessingContext | null;
};

type SessionState = {
  readonly job: Job | null;
  readonly review: ReviewSession | null;
  readonly batch: BatchReviewState | null;
};

const EMPTY_STATE: SessionState = { job: null, review: null, batch: null };

/**
 * Derive the job's review-gated state in ONE atomic write (D-004/D-005):
 * the export gate (`review.complete`) and both output-availability flags
 * come from the same ReviewSession fact, so they can never disagree.
 * Fail-closed: any pending mandatory decision keeps `safeOutputReady`
 * false; the confidential audit becomes available as soon as a review
 * session exists.
 */
function withDerivedReviewState(job: Job, review: ReviewSession): Job {
  const safeOutputReady = canFinalize(review);
  return Object.freeze({
    ...withReviewState(job, { complete: safeOutputReady }),
    outputs:
      job.kind === "text" || job.kind === "document"
        ? bindSingleOutputAvailability(job, review)
        : Object.freeze({ safeOutputReady, confidentialAuditReady: true }),
  }) as Job;
}

/**
 * Derive a document-batch job's review-gated state in ONE atomic write
 * (T17 #21 SD-6, corrected by CORR-B and by CORA-87-02). `review.complete`
 * remains the domain's single source of truth ({@link batchReviewComplete}:
 * every non-error item is `completed`), so the existing export step gate keeps
 * working unchanged.
 *
 * Output authority (CORA-87-02): the batch Safe output flag is the SYNCHRONIZED
 * derived mirror of the ONE shared Safe-summary readiness authority
 * ({@link batchSafeSummaryReady}) — the same fact the Privacy Gate and the
 * serializer consume — so the mirror never competes with or weakens it.
 *
 * #89: the batch Confidential Audit flag becomes the SAME synchronized
 * availability mirror (the same one shared readiness prerequisite). It is
 * never sufficient by itself to authorize Confidential bytes: the actual
 * batch artifact additionally requires the exact current per-item session
 * set, every session still finalizable, and fails closed without it (the
 * batch Confidential builder is the only bytes authority). The ACTIVE
 * document's ReviewSession is never presented as a batch-wide Confidential
 * Audit. Single-document/text behavior is owned by
 * {@link withDerivedReviewState} and unchanged.
 */
function withDerivedBatchReviewState(job: Job, sessions: BatchSessions | null = null): Job {
  const withReview = withReviewState(job, { complete: batchReviewComplete(job) });
  return Object.freeze({
    ...withReview,
    outputs: bindBatchOutputAvailability(withReview, sessions),
  });
}

/**
 * #78 (mid-attempt mutation preservation): a batch attempt's outcome job is
 * computed from its attempt-start snapshot, but the operator can record
 * explicit mutations while the attempt is in flight — recovery facts
 * (acknowledge/remove) on read-failed rows, which are visible with their
 * actions from the moment Review renders, and review completions on other
 * documents once sessions exist. Installing the snapshot wholesale would
 * silently revert those explicit mutations. The rebase keeps the CURRENT job
 * as the base and carries over ONLY the files the attempt itself owns:
 *
 * - the batch run owns every item that was `queued` at run start (the run
 *   skips any other item, so their current files — possibly carrying #78
 *   recovery facts recorded mid-run — are preserved);
 * - a retry owns exactly its retried item's outcome file.
 *
 * The caller has already established that `current` is the same job under the
 * same policy; otherwise the attempt's own stale-outcome drop applies.
 */
function rebaseRunOutcomeFiles(
  runJob: Job,
  begun: Job,
  current: Job,
  ownedOutcomeFiles?: Readonly<Record<number, JobSourceFile>>
): Job {
  if (begun.source.type !== "files" || runJob.source.type !== "files") return runJob;
  if (current.source.type !== "files") return runJob;
  const begunFiles = begun.source.files;
  const runFiles = runJob.source.files;
  const currentFiles = current.source.files;
  if (begunFiles.length !== runFiles.length || runFiles.length !== currentFiles.length) {
    return runJob;
  }
  const mergedFiles = runFiles.map((file, index) => {
    const owned = ownedOutcomeFiles?.[index];
    if (owned !== undefined) return owned;
    // The run owns items it actually processed: `queued` at run start. Items
    // it skipped (already `error` — read failures) keep the CURRENT file.
    return begunFiles[index].itemStatus === "queued" ? file : currentFiles[index];
  });
  return withDerivedBatchReviewState(
    Object.freeze({
      ...runJob,
      source: { type: "files", files: Object.freeze(mergedFiles) },
    }) as Job
  );
}

/** The batch item file at `index` of a files-source job (attempt-internal). */
function itemFileOf(job: Job, index: number): JobSourceFile {
  if (job.source.type !== "files") throw new Error("expected a files source");
  return job.source.files[index];
}

/**
 * HARDEN-01 WU-A: derive a structured job's export-gated state from the exact
 * structured preparation (the only authority that activates T19/date-age,
 * QID pseudonymization and Study-ID). Safe
 * and Confidential become available together, because both are produced from
 * the same reviewed configuration; any fail-closed block keeps both false.
 */
function withDerivedStructuredState(
  job: Job,
  configuration: StructuredConfiguration,
  plan: StructuredTransformPlan,
  preparation: StructuredOutputPreparation
): Job {
  const ready = preparation.status === "ready";
  return Object.freeze({
    ...withReviewState(job, { complete: ready }),
    outputs: bindStructuredOutputAvailability(job, {
      kind: "structured",
      configuration,
      plan,
      preparation,
    }),
  }) as Job;
}

/**
 * Engine loader seam (T22 #26 WU-D/WU-E): production callers use the default
 * loader (dedicated engine Worker off the main thread; in-process lazy seam
 * in Worker-less test environments); deterministic oracles inject a stub.
 * The loader runs ONCE per batch loop, not once per item.
 */
export type BatchEngineLoader = EngineLoader;

/**
 * #78 (correction F2): the discriminated result of ONE `retryBatchItem` call.
 * The two kinds are never conflated:
 *
 * - `settled`: the attempt actually RAN and installed its outcome atomically.
 *   `failure` is `null` exactly when the retried item reached a real success
 *   install (review authority created for that item), and carries the typed
 *   failure when the item was returned to a truthful `error`.
 * - `refused`: the call was stale/overlapping/invalid (job or policy authority
 *   changed since capture, an attempt already in flight for the job, no
 *   retained shared context, invalid index, non-retryable item, or a start
 *   dropped by a concurrent replacement) and performed ZERO mutation. A
 *   `refused` result is never a success and must never be reported as one.
 */
export type BatchItemRetryResult =
  | { readonly kind: "settled"; readonly failure: ProcessingFailure | null }
  | { readonly kind: "refused" };

/**
 * Per-item outcome callbacks for {@link runBatchReview}. Production callers
 * pass nothing; deterministic oracles may observe each item transition.
 */
export type BatchReviewRunOptions = {
  readonly engineLoader?: BatchEngineLoader;
  readonly onItemStart?: (index: number) => void;
  readonly onItemSuccess?: (index: number, session: ReviewSession) => void;
  readonly onItemFailure?: (index: number, failure: ProcessingFailure) => void;
};

/**
 * Result of {@link runBatchReview}: either the fully derived final job plus
 * the per-item sessions and the first non-error index (the item the reviewer
 * should land on), or the classified {@link ProcessingFailure} that aborted
 * the attempt before the loop could complete.
 */
export type BatchReviewRun =
  | {
      readonly ok: true;
      readonly job: Job;
      readonly sessions: Readonly<Record<number, ReviewSession>>;
      readonly activeIndex: number | null;
      /**
       * Batch failure recovery (#78): the final carried shared context after
       * the loop — the promoted context of the last success, or the
       * policy-owned initial context when nothing succeeded. The bridge
       * retains it for contextual retries and never exposes it to components.
       */
      readonly sharedContext: ProcessingContext;
    }
  | { readonly ok: false; readonly job: Job; readonly failure: ProcessingFailure };

/**
 * Run the batch review loop over the `queued` items of a document-batch job
 * (T17 #21 SD-4/SD-6). The job MUST already carry a running processing
 * attempt: the caller owns the T15 `processing` state, this helper only loops
 * and derives.
 *
 * Order and isolation: items are visited in selection order; only `queued`
 * items are processed. Each item is marked `processing` before the engine is
 * invoked OUTSIDE any React state updater, then `review-required` on success
 * or `error` on a classified failure. Zero-pending completion (T17 #21
 * CORR-A): a successful item whose ReviewSession already has zero pending
 * mandatory detections transitions DIRECTLY to `completed` via
 * {@link recordItemReviewCompletion} (a documented no-op-safe path from
 * `review-required`), because a session that can already be finalized must
 * never demand a fictitious decide/addManual action. A failure is recorded
 * and the loop CONTINUES so later documents still process (SD-4). The first
 * item starts from the policy-owned initial context built by
 * {@link createInitialProcessingContext} (a Job-scoped date-shift state for
 * the `v4.date-shift` policy, nothing extra otherwise); every success PROMOTES
 * the engine's returned context to `mode: "shared"` for the next item carrying
 * BOTH the returned `pseudonymState` AND the policy-owned `options` (passing it
 * as `"fresh"` would reset the pseudonym counters, and dropping `options` would
 * break the consistent Job-scoped date shift). A failed item contributes
 * NOTHING to the carried context, so cross-document consistency survives a
 * mid-batch failure.
 *
 * The returned job has `completeProcessing` applied and the batch review state
 * derived in one place; `engineLoader` is an oracle-only seam and production
 * callers pass nothing. Any unexpected throw outside the per-item catch is
 * classified and recorded with `failProcessing`, mirroring the single path.
 */
export async function runBatchReviewAsync(
  job: Job,
  options: BatchReviewRunOptions = {}
): Promise<BatchReviewRun> {
  const ownedLoader = options.engineLoader ? null : createDefaultEngineLoader();
  let working = job;
  const sessions: Record<number, ReviewSession> = {};
  // REC-02 WU-B: the FIRST item starts from the policy-owned initial context
  // (a Job-scoped date-shift state only for the `v4.date-shift` policy), not a
  // bare fresh context. Later successes promote it to shared mode.
  let carriedContext: ProcessingContext = createInitialProcessingContext(job, job.policyId);
  let activeIndex: number | null = null;

  try {
    // Inside the try (T22 #26 review correction): a rejected engine load is a
    // classified processing failure recorded on the job, never an unhandled
    // rejection or a permanently `running` attempt.
    const engine = await (options.engineLoader ?? ownedLoader!)();
    const totalItems = job.source.type === "files" ? job.source.files.length : 0;
    for (let index = 0; index < totalItems; index += 1) {
      if (batchItemStatus(working, index) !== "queued") continue;
      options.onItemStart?.(index);
      working = beginItemProcessing(working, index);
      const outcome = await processBatchItem(working, index, carriedContext, engine);
      if (outcome.ok) {
        working = recordItemProcessed(working, index);
        sessions[index] = outcome.session;
        if (activeIndex === null) activeIndex = index;
        // Zero-pending completion (T17 #21 CORR-A): a session with no pending
        // mandatory detections is already finalizable, so the item goes
        // straight to `completed` (no-op-safe from `review-required`)
        // instead of requiring a fictitious review decision.
        if (canFinalize(outcome.session)) {
          working = recordItemReviewCompletion(working, index, true);
        }
        carriedContext = promoteToSharedContext(outcome.context);
        options.onItemSuccess?.(index, outcome.session);
      } else {
        working = recordItemFailed(working, index, outcome.failure);
        // A failed item contributes nothing to the shared context (SD-4).
        options.onItemFailure?.(index, outcome.failure);
      }
    }
    return {
      ok: true,
      job: withDerivedBatchReviewState(completeProcessing(working), Object.freeze(sessions)),
      sessions,
      activeIndex,
      // #78: the carried context survives the attempt so a failed item can be
      // retried against the SAME shared state as the successful documents.
      sharedContext: carriedContext,
    };
  } catch (error) {
    const failure = classifyProcessingFailure(error);
    return { ok: false, job: failProcessing(working, failure), failure };
  } finally {
    ownedLoader?.cancel();
  }
}

/**
 * CORA-F2 (issue #92 corrective R1-F2): unique per-attempt identity token.
 * A fresh object is created per attempt; identity is by reference, so the
 * same Job+policy pair running two SEPARATE attempts (including across an
 * A→B→A policy change) always yields different tokens.
 */
type SingleAttemptToken = { readonly kind: "single-review-attempt" };

/**
 * CORA-F2 (issue #92 corrective R1-F2): the single-branch attempt guard held
 * in one private ref. Job+policy identity does NOT identify an attempt — the
 * `token` does. `phase` is `running` while the engine is pending and
 * `settling` from the moment the engine concluded until its committed outcome
 * is observed by the release effect. `released` marks the guard as freed by
 * that effect: the acquisition lock is gone, but the record (and with it the
 * token identity) is KEPT so the pure state updaters keep reading a stable
 * token fact — React may re-invoke queued updaters after their commit, and a
 * released-but-kept token makes those replays reproduce the already-committed
 * result instead of regressing it. Only a newer attempt's registration or a
 * Job/policy authority change (record → `null`) invalidates a token.
 */
type SingleAttemptGuard = {
  readonly jobId: string;
  readonly policyId: PrivacyPolicyId;
  readonly token: SingleAttemptToken;
  readonly phase: "running" | "settling";
  readonly released: boolean;
};

export function useJobSession() {
  const engineLoader = useMemo(createDefaultEngineLoader, []);
  useEffect(() => () => engineLoader.cancel(), [engineLoader]);
  const [state, setState] = useState<SessionState>(EMPTY_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;

  /**
   * CORA-F2 (issue #92 corrective R1-F2), point A: the single-branch attempt
   * guard — ONE active processing attempt per Job+policy at a time, acquired
   * SYNCHRONOUSLY in `startReview` (never React state: the lock must not wait
   * for a render). A new attempt replaces the guard only when the previous
   * one no longer belongs to the current Job/policy authority (finished or
   * authority-changed); the replacement invalidates the previous token.
   * Released ONLY by the effect below — never when the attempt Promise
   * resolves (the outcome may be computed and enqueued but not yet committed;
   * releasing then would allow a second start over a stale snapshot) and
   * never from inside a state updater.
   */
  const singleAttemptRef = useRef<SingleAttemptGuard | null>(null);

  /**
   * CORA-F2 (issue #92 corrective R1-F2), point C: guard release. Runs after
   * every commit and observes the COMMITTED state. The active attempt is
   * released only when (a) the same Job+policy shows its settled outcome —
   * `succeeded` with the ReviewSession installed, or `failed`/`unknown` with
   * the failure recorded — or (b) the Job was removed, replaced, or its
   * policy authority really changed. An intermediate committed `running`
   * render never releases it, so a pending engine keeps its guard until its
   * outcome is observable; a retry after `failed`/`unknown` becomes possible
   * exactly when the failure is visible in the committed state.
   *
   * (a) marks the guard `released`: the acquisition lock is freed while the
   * token identity is kept, so the pure state updaters — which React may
   * re-invoke after the commit with the pre-commit base state — keep seeing
   * their own token and reproduce the committed result (updater purity).
   * (b) drops the record entirely: the attempt's outcome is stale, so its
   * installers must reject from now on.
   */
  useEffect(() => {
    const guard = singleAttemptRef.current;
    if (guard === null) return;
    const job = state.job;
    if (job === null || job.id !== guard.jobId || job.policyId !== guard.policyId) {
      // The Job was removed, replaced, or its policy authority really changed:
      // the attempt no longer belongs to the current authority.
      singleAttemptRef.current = null;
      return;
    }
    // A released token is replay-stable only while its Job/policy authority remains current.
    if (guard.released) return;
    if (guard.phase !== "settling") return;
    const settled =
      (job.processing === "succeeded" && state.review !== null) ||
      ((job.processing === "failed" || job.processing === "unknown") && job.errors.length > 0);
    if (settled) singleAttemptRef.current = { ...guard, released: true };
  }, [state]);

  /**
   * Canonical structured configuration (T20 #24), held as DOMAIN state
   * alongside the job — never React-local UI state. It is keyed by job id so
   * a stale configuration can never leak onto a different job.
   */
  const [structured, setStructured] = useState<ClinicalPreservationScope | null>(null);
  // The pending preservation decision is job-domain state, not a class override.
  // Every new preparation revokes it synchronously, even before the next render.
  const [clinicalPreservation, setClinicalPreservation] =
    useState<ClinicalPreservationDecision | null>(null);
  const clinicalScopeRef = useRef<ClinicalPreservationScope | null>(null);
  const clinicalDecisionRef = useRef<ClinicalPreservationDecision | null>(null);
  const clinicalBaseRef = useRef<ClinicalPreservationScope | null>(null);
  const [exactStructuredDecisions, setExactStructuredDecisions] = useState<
    readonly ExactStructuredDecision[]
  >([]);
  const exactStructuredRef = useRef<readonly ExactStructuredDecision[]>([]);
  const [clinicalReconfirmationChoices, setClinicalReconfirmationChoices] = useState<
    readonly ClinicalReconfirmationChoice[]
  >([]);
  const reconfirmationRef = useRef<readonly ClinicalReconfirmationChoice[]>([]);

  const replaceStructured = useCallback((next: ClinicalPreservationScope | null) => {
    const prior = clinicalScopeRef.current;
    const choices = retainClinicalReconfirmationChoices(prior, next, [
      ...reconfirmationRef.current,
      ...(clinicalDecisionRef.current?.columns.map((c) => ({
        index: c.columnIndex,
        action: "preserve-clinical" as const,
      })) ?? []),
      ...exactStructuredRef.current.map((c) => ({ index: c.columnIndex, action: c.treatment })),
    ]);
    reconfirmationRef.current = choices;
    setClinicalReconfirmationChoices(choices);
    revokeClinicalPreservationDecision(clinicalDecisionRef.current);
    for (const receipt of exactStructuredRef.current) revokeExactStructuredTreatment(receipt);
    exactStructuredRef.current = [];
    setExactStructuredDecisions([]);

    clinicalBaseRef.current = null;
    clinicalScopeRef.current = next;
    clinicalDecisionRef.current = null;
    setClinicalPreservation(null);
    setStructured(next);
  }, []);
  const structuredRef = useRef(structured);
  structuredRef.current = structured;

  /**
   * Batch failure recovery (#78, REC-06): the job id of the retry attempt
   * currently in flight, or `null`. A second overlapping retry for the same
   * job is a no-op (double-fire guard); the ref resets when the attempt
   * settles, and a job replacement drops the stale outcome anyway.
   */
  const retryInFlightRef = useRef<string | null>(null);

  /**
   * Job-scoped structured output options (REC-04 WU-B, D-022): the canonical
   * Study-ID prefix + visit-numbering authority, held as DOMAIN state keyed
   * by job id alongside the configuration — never React-label-only state, so
   * normal V4 step navigation within the Job can never lose it and every
   * change re-derives output/gate state through the structured bridge below.
   * Memory-only (D-013): held in state, never persisted or logged. `null`
   * means no structured job holds options (never installed, or cleared).
   *
   * The stored prefix is the raw value as typed: an invalid non-blank value
   * is an explicit invalid state (see `structuredPrefixInvalid`) that blocks
   * preparation fail-closed — it is never sanitized into an accepted token.
   */
  const [structuredOptions, setStructuredOptions] = useState<{
    readonly jobId: string;
    readonly options: StructuredOutputOptions;
  } | null>(null);
  const structuredOptionsRef = useRef(structuredOptions);
  structuredOptionsRef.current = structuredOptions;

  /**
   * Job-scoped structured free-text review state (REC-03 WU-C, D-021): the
   * domain `StructuredFreeTextState` plus the position of the cell under
   * review in its row-major queue. Domain state held here — never React-local
   * UI state — so navigation can never mutate or certify review progress.
   * `null` means no processed free-text state exists for the current job
   * (never processed, or discarded as stale after a policy/config change).
   */
  const [freeText, setFreeText] = useState<{
    readonly jobId: string;
    readonly state: StructuredFreeTextState;
    readonly activeCell: number | null;
  } | null>(null);
  const freeTextAttemptRef = useRef<{
    jobId: string;
    policy: PrivacyPolicyId;
    source: Job["source"];
  } | null>(null);
  const freeTextRef = useRef(freeText);
  freeTextRef.current = freeText;

  /**
   * Create the Job and, when a policy is supplied, apply it to the NEW job in
   * the SAME atomic write (D-025): `setPolicy(createJob(input), policyId)` is
   * composed OUTSIDE the state updater (file convention above), so the very
   * first processing attempt already runs under the chosen policy and the job
   * is never processed as `standard` and re-tagged afterwards. The policy is
   * optional and defaults to the domain's own `standard`, so every existing
   * caller keeps its current behaviour; an unknown id is refused by the domain
   * `setPolicy` before anything is written.
   */
  const create = useCallback(
    (input: JobInput, policyId: PrivacyPolicyId = "standard") => {
      const job = setPolicy(createJob(input), policyId);
      engineLoader.cancel();
      replaceStructured(null);
      setStructuredOptions(null);
      setFreeText(null);
      setState({ job, review: null, batch: null });
    },
    [engineLoader, replaceStructured]
  );

  const clear = useCallback(() => {
    engineLoader.cancel();
    replaceStructured(null);
    setStructuredOptions(null);
    setFreeText(null);
    setState(EMPTY_STATE);
  }, [engineLoader, replaceStructured]);

  const navigate = useCallback((step: FlowStep) => {
    setState((current) =>
      current.job ? { ...current, job: goToStep(current.job, step) } : current
    );
  }, []);

  const advance = useCallback(() => {
    setState((current) => (current.job ? { ...current, job: advanceStep(current.job) } : current));
  }, []);

  /**
   * Install a canonical structured configuration with its exact plan +
   * preparation and derive the job's export-gated state in ONE write
   * (HARDEN-01 WU-A). The ONLY path that installs structured authority; it
   * is the exact bridge between Configure and the export gate. The optional
   * free-text review state is the WU-C cell authority: preparation reads
   * canonical reviewed final text only through it, and stays blocked without
   * a current, finalized, failure-free state. `outputOptions` is the REC-04
   * WU-B job-scoped options authority ( Study-ID prefix token text +
   * row-order visit numbering); absent options preserve legacy output
   * exactly, and an invalid prefix blocks fail-closed with an exact reason.
   */
  const installStructured = useCallback(
    (
      configuration: StructuredConfiguration,
      freeTextState: StructuredFreeTextState | null,
      outputOptions?: StructuredOutputOptions,
      preserveColumns = false
    ): void => {
      const job = stateRef.current.job;
      if (!job || job.kind !== "structured") return;
      const jobId = job.id;
      const policyId = job.policyId;
      const source = job.source;
      let plan = buildStructuredTransformPlan(configuration, {
        policyId: job.policyId,
        jobSeed: job.id,
      });
      let preparation = prepareStructuredOutput(configuration, plan, {
        freeText: freeTextState,
        ...(outputOptions === undefined ? {} : { outputOptions }),
      });
      const base = Object.freeze({ jobId: job.id, configuration, plan, preparation });
      const prior = clinicalScopeRef.current,
        clinical = clinicalDecisionRef.current,
        exact = exactStructuredRef.current;
      let carried = false;
      if (
        preserveColumns &&
        prior?.configuration === configuration &&
        prior.jobId === job.id &&
        prior.plan.policyId === job.policyId &&
        (clinical || exact.length)
      ) {
        const options = {
          freeText: freeTextState,
          ...(outputOptions === undefined ? {} : { outputOptions }),
        };
        const pendingPlan = buildStructuredTransformPlan(configuration, {
          policyId: job.policyId,
          jobSeed: job.id,
          ...(clinical ? { clinicalPreservation: { scope: prior, decision: clinical } } : {}),
          ...(exact.length ? { exactClinical: { scope: prior, decisions: exact } } : {}),
        });
        const pending = Object.freeze({
          jobId: job.id,
          configuration,
          plan: pendingPlan,
          preparation: prepareStructuredOutput(configuration, pendingPlan, options),
        });
        if (
          (!clinical || transferClinicalPreservationDecision(prior, pending, clinical, false)) &&
          (!exact.length || transferExactStructuredTreatments(prior, pending, exact, false))
        ) {
          if (clinical) transferClinicalPreservationDecision(prior, pending, clinical);
          if (exact.length) transferExactStructuredTreatments(prior, pending, exact);
          const next = activateClinicalCandidate(pending, clinical, exact, options);
          clinicalBaseRef.current = base;
          clinicalScopeRef.current = next;
          setStructured(next);
          plan = next.plan;
          preparation = next.preparation;
          carried = true;
        }
      }
      if (!carried) replaceStructured(base);
      setState((current) =>
        current.job?.id === jobId &&
        current.job.policyId === policyId &&
        current.job.source === source &&
        current.job.kind === "structured"
          ? {
              ...current,
              job: withDerivedStructuredState(current.job, configuration, plan, preparation),
            }
          : current
      );
    },
    [replaceStructured]
  );

  /**
   * Read the options held for one job id (`undefined` when none belong to
   * it). Every configuration transition below passes the result into
   * {@link installStructured} so output/gate state always re-derives through
   * the same options authority.
   */
  const optionsForJob = useCallback((jobId: string): StructuredOutputOptions | undefined => {
    const held = structuredOptionsRef.current;
    return held !== null && held.jobId === jobId ? held.options : undefined;
  }, []);

  // All pending clinical decisions compose in one exact plan. Undo restores
  // only the selected decision; source/options/policy changes revoke all.
  const installPendingClinicalPlan = useCallback(
    (
      expected: ClinicalPreservationScope,
      decision: ClinicalPreservationDecision | null,
      exact: readonly ExactStructuredDecision[]
    ): boolean => {
      const job = stateRef.current.job;
      if (
        !job ||
        job.kind !== "structured" ||
        job.currentStep !== "configure" ||
        job.id !== expected.jobId ||
        job.policyId !== expected.plan.policyId ||
        clinicalScopeRef.current !== expected
      )
        return false;
      const priorClinical = clinicalDecisionRef.current,
        priorExact = exactStructuredRef.current;
      const base = clinicalBaseRef.current ?? expected;
      try {
        let next: ClinicalPreservationScope;
        if (!decision && exact.length === 0) {
          next = Object.freeze({ ...base });
        } else {
          const plan = buildStructuredTransformPlan(expected.configuration, {
            policyId: job.policyId,
            jobSeed: job.id,
            ...(decision ? { clinicalPreservation: { scope: expected, decision } } : {}),
            ...(exact.length ? { exactClinical: { scope: expected, decisions: exact } } : {}),
          });
          const held = freeTextRef.current,
            outputOptions = optionsForJob(job.id);
          const preparation = prepareStructuredOutput(expected.configuration, plan, {
            freeText: held?.jobId === job.id ? held.state : null,
            ...(outputOptions === undefined ? {} : { outputOptions }),
          });
          next = Object.freeze({
            jobId: job.id,
            configuration: expected.configuration,
            plan,
            preparation,
          });
          // Check both receipts before either transfer; all writes synchronous.
          if (
            (decision && !transferClinicalPreservationDecision(expected, next, decision, false)) ||
            (exact.length && !transferExactStructuredTreatments(expected, next, exact, false))
          )
            return false;
          if (decision) transferClinicalPreservationDecision(expected, next, decision);
          if (exact.length) transferExactStructuredTreatments(expected, next, exact);
          next = activateClinicalCandidate(next, decision, exact, {
            freeText: held?.jobId === job.id ? held.state : null,
            ...(outputOptions === undefined ? {} : { outputOptions }),
          });
        }
        if (priorClinical && priorClinical !== decision)
          revokeClinicalPreservationDecision(priorClinical);
        for (const receipt of priorExact)
          if (!exact.includes(receipt)) revokeExactStructuredTreatment(receipt);
        clinicalBaseRef.current = decision || exact.length ? base : null;
        clinicalScopeRef.current = next;
        clinicalDecisionRef.current = decision;
        const frozen = Object.freeze([...exact]);
        exactStructuredRef.current = frozen;
        setStructured(next);
        setClinicalPreservation(decision);
        setExactStructuredDecisions(frozen);
        // A fresh receipt consumes a preference; an undo cannot resurrect it.
        const accepted = new Set([
          ...(decision?.columns.map((c) => c.columnIndex) ?? []),
          ...frozen.map((c) => c.columnIndex),
        ]);
        const remainingDrafts = Object.freeze(
          reconfirmationRef.current.filter((c) => !accepted.has(c.index))
        );
        reconfirmationRef.current = remainingDrafts;
        setClinicalReconfirmationChoices(remainingDrafts);
        setState((current) =>
          current.job?.id === job.id &&
          current.job.source === job.source &&
          current.job.policyId === job.policyId &&
          current.job.kind === "structured"
            ? {
                ...current,
                job: withDerivedStructuredState(
                  current.job,
                  next.configuration,
                  next.plan,
                  next.preparation
                ),
              }
            : current
        );
        return true;
      } catch {
        return false;
      }
    },
    [optionsForJob]
  );
  const confirmClinicalPreservation = useCallback(
    (
      expected: ClinicalPreservationScope,
      indices: readonly number[],
      excluded: readonly number[]
    ): boolean => {
      if (clinicalDecisionRef.current !== null) return false;
      const decision = confirmClinicalPreservationDecision(
        clinicalScopeRef.current,
        expected,
        indices,
        excluded
      );
      if (!decision) return false;
      if (installPendingClinicalPlan(expected, decision, exactStructuredRef.current)) return true;
      revokeClinicalPreservationDecision(decision);
      return false;
    },
    [installPendingClinicalPlan]
  );
  const confirmExactStructuredClinical = useCallback(
    (
      expected: ClinicalPreservationScope,
      index: number,
      treatment: ExactClinicalTreatment
    ): boolean => {
      if (exactStructuredRef.current.some((r) => r.columnIndex === index)) return false;
      const receipt = confirmExactStructuredTreatment(
        clinicalScopeRef.current,
        expected,
        index,
        treatment
      );
      if (!receipt) return false;
      if (
        installPendingClinicalPlan(expected, clinicalDecisionRef.current, [
          ...exactStructuredRef.current,
          receipt,
        ])
      )
        return true;
      revokeExactStructuredTreatment(receipt);
      return false;
    },
    [installPendingClinicalPlan]
  );
  const undoExactStructuredClinical = useCallback(
    (expected: ClinicalPreservationScope, index: number): boolean => {
      if (!exactStructuredRef.current.some((r) => r.columnIndex === index)) return false;
      return installPendingClinicalPlan(
        expected,
        clinicalDecisionRef.current,
        exactStructuredRef.current.filter((r) => r.columnIndex !== index)
      );
    },
    [installPendingClinicalPlan]
  );
  const undoClinicalPreservation = useCallback(
    (expected: ClinicalPreservationScope): void => {
      if (clinicalDecisionRef.current)
        installPendingClinicalPlan(expected, null, exactStructuredRef.current);
    },
    [installPendingClinicalPlan]
  );
  const invalidateClinicalPreservation = useCallback(
    (expected: ClinicalPreservationScope) => {
      const job = stateRef.current.job;
      if (
        clinicalScopeRef.current !== expected ||
        !job ||
        job.kind !== "structured" ||
        job.id !== expected.jobId ||
        job.policyId !== expected.plan.policyId
      )
        return;
      const base = clinicalBaseRef.current ?? expected;
      const restored = Object.freeze({ ...base });
      replaceStructured(restored);
      if (base !== expected)
        setState((current) =>
          current.job?.id === job.id &&
          current.job.source === job.source &&
          current.job.policyId === job.policyId &&
          current.job.kind === "structured"
            ? {
                ...current,
                job: withDerivedStructuredState(
                  current.job,
                  restored.configuration,
                  restored.plan,
                  restored.preparation
                ),
              }
            : current
        );
    },
    [replaceStructured]
  );

  /**
   * Recompute the canonical structured plan + exact preparation from a
   * reviewed configuration and derive the job's export-gated state in ONE
   * write (HARDEN-01 WU-A). A configuration/action change that alters the
   * free-text cell set (or any policy drift) discards the held cell sessions
   * as stale in the same transition — stale review state can never certify
   * Safe output; the operator reprocesses explicitly under the new facts.
   * An explicit `outputOptions` replaces the held options for this
   * transition (patient-authority changes); otherwise the held job options
   * carry over unchanged.
   */
  const applyStructuredConfiguration = useCallback(
    (configuration: StructuredConfiguration, outputOptions?: StructuredOutputOptions): void => {
      const job = stateRef.current.job;
      const prior = structuredRef.current;
      if (job?.kind === "structured" && prior?.jobId === job.id)
        transferManualKeeps(prior.configuration, configuration, {
          jobId: job.id,
          policyId: job.policyId,
        });
      const held = freeTextRef.current;
      const kept =
        job !== null &&
        job.kind === "structured" &&
        held !== null &&
        held.jobId === job.id &&
        isFreeTextCellSetCurrent(configuration, held.state, job.policyId)
          ? held.state
          : null;
      if (kept === null && held !== null) setFreeText(null);
      const effective = outputOptions ?? (job === null ? undefined : optionsForJob(job.id));
      if (outputOptions !== undefined && job !== null) {
        setStructuredOptions({ jobId: job.id, options: outputOptions });
      }
      installStructured(configuration, kept, effective);
    },
    [installStructured, optionsForJob]
  );

  /** One deliberate confirmation of the visible current proposals. Stage all
   * configuration, receipts, output and derived job privately. Commit the
   * whole candidate once, or revoke only the staged receipts on refusal.
   * In particular, never install an intermediate configuration. */
  const applyRecommendedClinicalTreatments = useCallback(
    (
      expected: ClinicalPreservationScope,
      excluded: readonly number[],
      acknowledgedExactIndices: readonly number[],
      mode: "recommended" | "reconfirm" = "recommended"
    ): boolean => {
      const job = stateRef.current.job;
      if (
        !job ||
        job.kind !== "structured" ||
        job.currentStep !== "configure" ||
        job.id !== expected.jobId ||
        job.policyId !== expected.plan.policyId ||
        clinicalScopeRef.current !== expected
      )
        return false;
      const previousClinical = clinicalDecisionRef.current;
      const previousExact = exactStructuredRef.current;
      const confirmed = new Set([
        ...(previousClinical?.columns.map((c) => c.columnIndex) ?? []),
        ...previousExact.map((c) => c.columnIndex),
      ]);
      const excludedIndices = new Set(excluded);
      const drafts = retainClinicalReconfirmationChoices(
        expected,
        expected,
        reconfirmationRef.current
      ).filter((c) => !excludedIndices.has(c.index) && !confirmed.has(c.index));
      const choices =
        mode === "reconfirm"
          ? drafts
          : clinicalRecommendations(
              expected,
              new Set([...excluded, ...drafts.map((c) => c.index)]),
              confirmed
            );
      if (!choices.length) return false;
      // A bulk action must disclose the exact columns it authorizes. Recompute
      // the proposal under the current authority; reject stale or partial scope
      // before making any change. Already-confirmed receipts are separate.
      const exactIndices = choices
        .filter((c) => c.action === "exact-age" || c.action === "exact-care-date")
        .map((c) => c.index);
      if (
        !Array.isArray(acknowledgedExactIndices) ||
        acknowledgedExactIndices.length !== exactIndices.length ||
        new Set(acknowledgedExactIndices).size !== exactIndices.length ||
        !exactIndices.every((index) => acknowledgedExactIndices.includes(index))
      )
        return false;
      let decision: ClinicalPreservationDecision | null = null;
      const exact: ExactStructuredDecision[] = [];
      let committed = false;
      try {
        const configuration = stageClinicalRecommendations(expected, choices);
        transferManualKeeps(expected.configuration, configuration, {
          jobId: job.id,
          policyId: job.policyId,
        });
        const clinicalIndices = [
          ...(previousClinical?.columns.map((c) => c.columnIndex) ?? []),
          ...choices.filter((c) => c.action === "preserve-clinical").map((c) => c.index),
        ];
        const exactChoices = [
          ...previousExact.map((r) => ({ index: r.columnIndex, treatment: r.treatment })),
          ...choices.flatMap((c) =>
            c.action === "exact-age" || c.action === "exact-care-date"
              ? [{ index: c.index, treatment: c.action }]
              : []
          ),
        ];
        const held = freeTextRef.current;
        const kept =
          held?.jobId === job.id &&
          isFreeTextCellSetCurrent(configuration, held.state, job.policyId)
            ? held
            : null;
        const outputOptions = optionsForJob(job.id);
        const options = {
          freeText: kept?.state ?? null,
          ...(outputOptions === undefined ? {} : { outputOptions }),
        };
        const basePlan = buildStructuredTransformPlan(configuration, {
          policyId: job.policyId,
          jobSeed: job.id,
        });
        const base = Object.freeze({
          jobId: job.id,
          configuration,
          plan: basePlan,
          preparation: prepareStructuredOutput(configuration, basePlan, options),
        });
        decision = clinicalIndices.length
          ? confirmClinicalPreservationDecision(base, base, clinicalIndices, excluded)
          : null;
        if (clinicalIndices.length && !decision) return false;
        for (const item of exactChoices) {
          const receipt = confirmExactStructuredTreatment(base, base, item.index, item.treatment);
          if (!receipt) return false;
          exact.push(receipt);
        }
        let next: ClinicalPreservationScope = base;
        if (decision || exact.length) {
          const plan = buildStructuredTransformPlan(configuration, {
            policyId: job.policyId,
            jobSeed: job.id,
            ...(decision ? { clinicalPreservation: { scope: base, decision } } : {}),
            ...(exact.length ? { exactClinical: { scope: base, decisions: exact } } : {}),
          });
          const pending = Object.freeze({
            jobId: job.id,
            configuration,
            plan,
            preparation: prepareStructuredOutput(configuration, plan, options),
          });
          if (
            (decision && !transferClinicalPreservationDecision(base, pending, decision, false)) ||
            (exact.length && !transferExactStructuredTreatments(base, pending, exact, false))
          )
            return false;
          if (decision && !transferClinicalPreservationDecision(base, pending, decision))
            return false;
          if (exact.length && !transferExactStructuredTreatments(base, pending, exact))
            return false;
          next = activateClinicalCandidate(pending, decision, exact, options);
        }
        // Every fallible derivation, including gate binding, precedes the
        // live commit. A blocked candidate can be a valid confirmation (text
        // is not yet reviewed); it does not authorize an export.
        const derivedJob = withDerivedStructuredState(
          job,
          configuration,
          next.plan,
          next.preparation
        );
        const frozenExact = Object.freeze([...exact]);
        const accepted = new Set([
          ...(decision?.columns.map((c) => c.columnIndex) ?? []),
          ...exact.map((c) => c.columnIndex),
        ]);
        const remainingDrafts = Object.freeze(
          retainClinicalReconfirmationChoices(expected, next, reconfirmationRef.current).filter(
            (c) => !accepted.has(c.index)
          )
        );
        if (clinicalScopeRef.current !== expected || stateRef.current.job !== job) return false;

        // Single synchronous publication. Prior receipts are untouched until
        // here; no intermediate render or gate can see a half-applied batch.
        revokeClinicalPreservationDecision(previousClinical);
        for (const receipt of previousExact) revokeExactStructuredTreatment(receipt);
        clinicalBaseRef.current = decision || exact.length ? base : null;
        clinicalScopeRef.current = next;
        structuredRef.current = next;
        clinicalDecisionRef.current = decision;
        exactStructuredRef.current = frozenExact;
        reconfirmationRef.current = remainingDrafts;
        freeTextRef.current = kept;
        setStructured(next);
        setClinicalPreservation(decision);
        setExactStructuredDecisions(frozenExact);
        setClinicalReconfirmationChoices(remainingDrafts);
        if (held !== kept) setFreeText(kept);
        setState((current) => (current.job === job ? { ...current, job: derivedJob } : current));
        committed = true;
        return true;
      } catch {
        return false;
      } finally {
        if (!committed) {
          revokeClinicalPreservationDecision(decision);
          for (const receipt of exact) revokeExactStructuredTreatment(receipt);
        }
      }
    },
    [optionsForJob]
  );

  const updatePolicy = useCallback(
    (policyId: PrivacyPolicyId) => {
      const current = stateRef.current;
      if (!current.job) return;
      if (current.job.policyId === policyId) return;
      // PR #40 corrective C2: a REAL policy change invalidates any existing
      // ReviewSession in the same atomic write — the domain transition resets
      // the derived review/output state and the bridge drops the stale session.
      // T17 #21 SD-8: for a batch the domain returns non-error items to
      // `queued`, so every per-item session is dropped in the same write.
      const next = setPolicy(current.job, policyId);
      engineLoader.cancel();
      let job: Job = next;
      const structuredState = structuredRef.current;
      if (
        next.kind === "structured" &&
        structuredState !== null &&
        structuredState.jobId === next.id
      ) {
        // The structured plan depends on the policy: recompute it and re-derive
        // the gate in the same transition. REC-03 WU-C: a REAL policy change
        // invalidates the held free-text sessions in the same atomic write —
        // they were processed under the previous policy and must be
        // reprocessed explicitly under the new one, never reused.
        setFreeText(null);
        const configuration = Object.freeze({ ...structuredState.configuration });
        const plan = buildStructuredTransformPlan(configuration, {
          policyId: next.policyId,
          jobSeed: next.id,
        });
        const heldOptions = optionsForJob(next.id);
        const preparation = prepareStructuredOutput(configuration, plan, {
          ...(heldOptions === undefined ? {} : { outputOptions: heldOptions }),
        });
        replaceStructured(
          Object.freeze({
            jobId: next.id,
            configuration,
            plan,
            preparation,
          })
        );
        job = withDerivedStructuredState(next, configuration, plan, preparation);
      }
      setState({ job, review: null, batch: null });
    },
    [engineLoader, optionsForJob, replaceStructured]
  );

  /**
   * Batch read phase (T17 #21 SD-2/SD-3): mark one item `reading`, then record
   * its read outcome (`queued` with held text, or `error` with a typed item
   * error). State is read through the ref and written atomically so a wrong
   * state throws the typed domain error to the caller instead of being
   * swallowed by a React updater.
   */
  const beginBatchItemRead = useCallback((index: number) => {
    const current = stateRef.current;
    if (!current.job) return;
    const job = beginItemRead(current.job, index);
    setState((state) => (state.job ? { ...state, job } : state));
  }, []);

  const recordBatchItemRead = useCallback((index: number, outcome: BatchItemReadOutcome) => {
    const current = stateRef.current;
    if (!current.job) return;
    const job = recordItemRead(current.job, index, outcome);
    setState((state) => (state.job ? { ...state, job } : state));
  }, []);

  /**
   * Run and record ONE processing attempt, then install the resulting
   * ReviewSession. This is the single bridge entry point into review, and the
   * only production path that installs a review session from a job (T15 #19).
   *
   * A processing attempt has two explicit halves: `beginProcessing` marks the
   * attempt as `running` BEFORE any engine call, and a success may only be
   * recorded with `completeProcessing`. That is why success is never inferred:
   * the domain only reaches `succeeded` from `running`, so an outcome can
   * never be fabricated for an attempt that was not started. On a throw the
   * failure is classified and recorded with `failProcessing`, and the typed
   * {@link ProcessingFailure} is returned so the caller can surface its
   * message (this method never throws for a typed processing failure).
   *
   * Ordered calls and deferred React lanes compose correctly (issue #92):
   * every domain transition is composed OUTSIDE the state updaters (React
   * swallows updater errors) from the REAL attempt captured at begin time;
   * the updaters are pure, guarded installers of the attempt facts, so an
   * engine result applied before the begin updater still concludes one
   * legitimate outcome and the late begin is a no-op.
   *
   * CORA-F2 (issue #92 corrective R1-F2): the single branch holds a
   * synchronous per-attempt guard (one ref, one unique token per attempt).
   * A second `startReview` for the same Job+policy while an attempt is
   * active is an exact no-op — Job+policy identity is NOT attempt identity,
   * so a superseded attempt's late outcome can never install over another
   * attempt's facts. The guard is released only after the settled outcome is
   * visible in the committed state (see the release effect), never when the
   * Promise resolves.
   *
   * A document batch takes the {@link runBatchReview} path instead: per-item
   * sessions are installed at once and the batch guard below makes a second
   * call (or any re-fire from the shell's review-step effect) an exact no-op
   * while the sessions exist.
   */
  const startReview = useCallback(async (): Promise<ProcessingFailure | null> => {
    const current = stateRef.current;
    if (!current.job || current.review || current.batch) return null;
    const job = current.job;

    /**
     * Async gap guard (T22 #26 WU-D, review correction): while the engine
     * promise is pending the session may have been cleared, replaced, or the
     * JOB'S POLICY may have changed (a real policy change resets the derived
     * review state and returns batch items to `queued`, PR #40 corrective
     * C2/SD-8). A stale outcome is only installed when the current job is
     * still the SAME job with the SAME policy the attempt started under —
     * installing a review built under the previous policy onto a
     * policy-changed job would let decisions proceed under the wrong policy.
     */
    const jobStillCurrent = (): boolean => {
      const latest = stateRef.current.job;
      if (latest === null) return false;
      return latest.id === job.id && latest.policyId === job.policyId;
    };

    if (job.kind === "document-batch") {
      const begun = beginProcessing(job);
      setState((state) => (state.job ? { ...state, job: begun } : state));
      const run = await runBatchReviewAsync(begun, { engineLoader });
      if (!jobStillCurrent()) return null;
      if (!run.ok) {
        setState((state) =>
          jobStillCurrent() && state.job !== null
            ? { ...state, job: rebaseRunOutcomeFiles(run.job, begun, state.job) }
            : state
        );
        return run.failure;
      }
      const sessions = Object.freeze({ ...run.sessions });
      setState((state) =>
        jobStillCurrent() && state.job !== null
          ? {
              job: withDerivedBatchReviewState(
                rebaseRunOutcomeFiles(run.job, begun, state.job),
                sessions
              ),
              review: null,
              batch: {
                sessions,
                activeIndex: run.activeIndex,
                sharedContext: run.sharedContext,
              },
            }
          : state
      );
      return null;
    }

    // CORA-F2 (issue #92 corrective R1-F2), point A: the synchronous attempt
    // guard. Job+policy identity is NOT attempt identity: a second
    // `startReview` for the SAME Job and policy while an attempt is active is
    // an exact no-op — no engine load, no second begin, no second token. A
    // Job already committed as `running` never starts another processing
    // either (this also covers runs started by the structured free-text
    // loop). A new attempt registers its guard below only when the previous
    // guard no longer belongs to the current Job/policy authority; the
    // replacement invalidates the previous token.
    const activeGuard = singleAttemptRef.current;
    if (
      activeGuard !== null &&
      !activeGuard.released &&
      activeGuard.jobId === job.id &&
      activeGuard.policyId === job.policyId
    ) {
      return null;
    }
    if (job.processing === "running") return null;
    const initialProcessing = job.processing;
    // Issue #92: every domain transition is composed OUTSIDE the state
    // updaters (file convention above — React swallows updater errors), from
    // the REAL attempt captured here. The updaters below are pure installers
    // that can never throw a domain transition error, in any application
    // order (including the observed engine-resolves-before-begin-commit
    // interleaving where React invokes the success updater over the `idle`
    // job). Domain exceptions (e.g. `beginProcessing` on a `succeeded` job
    // without an intervening invalidation) propagate untouched.
    const begun = beginProcessing(job);
    // CORA-F2, point A: the token is created and registered BEFORE the first
    // setState and before the engine invocation, synchronously.
    const token: SingleAttemptToken = { kind: "single-review-attempt" };
    singleAttemptRef.current = {
      jobId: job.id,
      policyId: job.policyId,
      token,
      phase: "running",
      released: false,
    };
    // Own-token guard access: an attempt may only touch the guard while IT is
    // the active authority — a superseded attempt never releases or retires a
    // LATER attempt's guard (CORA-F2, point C.5).
    const guardIsOwn = (): boolean => {
      const guard = singleAttemptRef.current;
      return guard !== null && guard.token === token;
    };
    const releaseOwnGuard = (): void => {
      if (guardIsOwn()) singleAttemptRef.current = null;
    };
    // CORA-F2, point C: the engine concluded — mark the attempt `settling`
    // BEFORE enqueueing its outcome, keeping the token held.
    const markSettling = (): void => {
      const guard = singleAttemptRef.current;
      if (guard !== null && guard.token === token) {
        singleAttemptRef.current = { ...guard, phase: "settling" };
      }
    };
    // The begin fact may only install while the attempt is genuinely still
    // `running` (engine pending); once the engine concluded (`settling`) the
    // outcome installer owns the state, so a late/replayed begin can never
    // regress a committed outcome to `running` — including a retry attempt
    // whose captured initial state (`failed`) equals the committed one.
    const beginGuardActive = (): boolean => {
      const guard = singleAttemptRef.current;
      return guard !== null && guard.token === token && guard.phase === "running";
    };
    setState((state) => {
      // Install `running` only for the SAME job, policy, attempt-initial
      // processing state and ACTIVE attempt token, so a deferred-lane replay
      // can never overwrite a later `succeeded`/`failed` fact (reverse
      // application order: the engine result already installed → the late
      // begin is a no-op, never a regression to `running`), and a superseded
      // attempt's begin can never install over a different attempt's facts
      // (CORA-F2, point B).
      if (
        state.job === null ||
        state.job.id !== job.id ||
        state.job.policyId !== job.policyId ||
        state.job.processing !== initialProcessing ||
        !beginGuardActive()
      ) {
        return state;
      }
      // Install ONLY the attempt fact (processing → running) merged over the
      // RECEIVED job, never the pre-await `begun` snapshot: queued navigation
      // changes that do not touch id/policy/processing (currentStep,
      // visitedSteps, …) are preserved, mirroring the outcome updaters.
      return {
        ...state,
        job: Object.freeze({
          ...state.job,
          processing: begun.processing,
        }) as Job,
      };
    });
    // ONLY the engine await is covered by this catch: composing or installing
    // the success/failure transitions stays outside, so a domain invariant
    // violation in composition is never masked as a typed attempt failure.
    let review: ReviewSession;
    try {
      review = await startReviewSessionAsync(job, engineLoader);
    } catch (error) {
      // Async gap guard: a cleared, replaced or policy-changed session drops
      // the stale outcome instead of attaching it to the wrong job. The
      // discard releases ONLY this attempt's own token, never a later
      // attempt's guard (CORA-F2, point C.5).
      if (!jobStillCurrent()) {
        releaseOwnGuard();
        return null;
      }
      const failure = classifyProcessingFailure(error);
      // Composed outside the updater from the same real begun attempt, with
      // the same stale protection; the typed failure value is preserved for
      // the caller and reducer errors are never swallowed.
      const failed = failProcessing(begun, failure);
      markSettling();
      setState((state) => {
        // Received-state identity guards IN ADDITION to the ref guard: a Job
        // substituted mid-await may reach this updater before the ref is
        // refreshed; installing the old attempt's failure onto it is
        // forbidden. The ACTIVE token must still be this attempt's, and the
        // received processing state must still be compatible with THIS
        // attempt (`running`, or the captured initial state when the
        // legitimate outcome is applied before the begin updater) — never a
        // terminal state produced by a different outcome, and never a state
        // carrying a foreign ReviewSession (CORA-F2, point B).
        if (
          state.job === null ||
          state.job.id !== job.id ||
          state.job.policyId !== job.policyId ||
          !jobStillCurrent() ||
          !guardIsOwn() ||
          state.review !== null ||
          (state.job.processing !== "running" && state.job.processing !== initialProcessing)
        ) {
          return state;
        }
        // Install ONLY the attempt facts (processing outcome and errors).
        // Unrelated changes made during the await are preserved from the
        // received job; the begun snapshot is never re-installed.
        return {
          ...state,
          job: Object.freeze({
            ...state.job,
            processing: failed.processing,
            errors: failed.errors,
          }) as Job,
        };
      });
      return failure;
    }
    // Async gap guard: a cleared, replaced or policy-changed session drops
    // the stale outcome instead of attaching a review to the wrong job or
    // to a job under a different policy. The discard releases ONLY this
    // attempt's own token, never a later attempt's guard (CORA-F2, C.5).
    if (!jobStillCurrent()) {
      releaseOwnGuard();
      return null;
    }
    // Composed from `begun` — the legitimately begun attempt — never from
    // whatever state the updater receives, so `idle` is never treated as a
    // satisfied attempt. This composition is OUTSIDE the engine catch above:
    // a domain invariant violation here propagates instead of being
    // classified as a typed attempt failure.
    const completed = completeProcessing(withDerivedReviewState(begun, review));
    markSettling();
    setState((state) => {
      // Received-state identity guards IN ADDITION to the ref guard (same
      // rationale as the failure updater above), plus the ACTIVE-token and
      // received-state compatibility guards of CORA-F2 point B: the received
      // processing must still be `running` or the captured initial state,
      // and a foreign ReviewSession or batch authority is never overwritten.
      if (
        state.job === null ||
        state.job.id !== job.id ||
        state.job.policyId !== job.policyId ||
        !jobStillCurrent() ||
        !guardIsOwn() ||
        state.review !== null ||
        state.batch !== null ||
        (state.job.processing !== "running" && state.job.processing !== initialProcessing)
      ) {
        return state;
      }
      // Install ONLY the attempt facts (processing outcome, derived review
      // gate and outputs, plus the ReviewSession below). Unrelated changes
      // made during the await (currentStep, visitedSteps, …) are preserved
      // from the received job; the begun snapshot is never re-installed.
      return {
        ...state,
        job: Object.freeze({
          ...state.job,
          processing: completed.processing,
          review: completed.review,
          outputs: completed.outputs,
        }) as Job,
        review,
        batch: null,
      };
    });
    return null;
  }, [engineLoader]);

  const decide = useCallback(
    (id: string, decision: ExplicitDecisionStatus, extras?: DecisionExtras) => {
      const current = stateRef.current;
      // REC-03 WU-C: a structured job with free-text state decides the ACTIVE
      // cell's session through the same domain transition. The decided session
      // is replaced (never mutated) and the preparation + gate re-derive in
      // the same transition, so Safe output always reads canonical final text.
      const held = freeTextRef.current;
      const structuredState = structuredRef.current;
      if (
        current.job?.kind === "structured" &&
        current.job.processing !== "running" &&
        held !== null &&
        structuredState !== null &&
        held.jobId === current.job.id
      ) {
        const outcome = held.activeCell === null ? undefined : held.state.cells[held.activeCell];
        if (outcome === undefined || !outcome.ok) return;
        const session = applyDecision(outcome.session, id, decision, extras);
        const nextState = replaceFreeTextCellSession(
          held.state,
          outcome.cell.columnIndex,
          outcome.cell.rowIndex,
          session
        );
        const nextHeld = {
          ...held,
          state: nextState,
          activeCell: completedCellTarget(outcome.session, session, nextState, held.activeCell!),
        };
        freeTextRef.current = nextHeld;
        setFreeText(nextHeld);
        installStructured(
          structuredState.configuration,
          nextState,
          optionsForJob(current.job.id),
          true
        );
        return;
      }
      if (current.batch) {
        const activeIndex = current.batch.activeIndex;
        const activeSession =
          activeIndex === null ? undefined : current.batch.sessions[activeIndex];
        if (activeIndex === null || !current.job || !activeSession) return;
        const review = applyDecision(activeSession, id, decision, extras);
        // SD-5: completion is recomputed for the ACTIVE item only, and the
        // derived gate/outputs are re-derived in the SAME atomic write.
        const updatedJob = recordItemReviewCompletion(
          current.job,
          activeIndex,
          canFinalize(review)
        );
        const sessions = Object.freeze({ ...current.batch.sessions, [activeIndex]: review });
        setState({
          job: withDerivedBatchReviewState(updatedJob, sessions),
          review: null,
          batch: {
            sessions,
            activeIndex,
            sharedContext: current.batch.sharedContext,
          },
        });
        return;
      }
      if (!current.review) return;
      assertTextIdentityDecisionAllowed(current.review, id, decision, extras);
      const review = applyDecision(current.review, id, decision, extras);
      setState({
        job: current.job ? withDerivedReviewState(current.job, review) : null,
        review,
        batch: null,
      });
    },
    [installStructured, optionsForJob]
  );

  /** Shared narrative transaction: exact active session, material, policy and review step.
   * Batch decisions preserve other documents and the engine's shared context.
   * Identity groups stay single-material until a batch-wide code allocator exists.
   */
  const changeNarrative = useCallback(
    (
      expected: ReviewSession,
      policy: PrivacyPolicyId | undefined,
      change: (session: ReviewSession) => ReviewSession,
      singleOnly = false
    ) => {
      const current = stateRef.current,
        job = current.job;
      if (!job || job.currentStep !== "review" || (policy !== undefined && job.policyId !== policy))
        return;
      if (job.kind === "structured") {
        const held = freeTextRef.current,
          scope = clinicalScopeRef.current;
        if (
          singleOnly ||
          job.processing === "running" ||
          !held ||
          held.jobId !== job.id ||
          !scope ||
          scope.jobId !== job.id ||
          scope.plan.policyId !== job.policyId ||
          held.state.policyId !== job.policyId ||
          held.activeCell === null
        )
          return;
        const cell = held.state.cells[held.activeCell];
        if (!cell?.ok || cell.session !== expected) return;
        const session = change(expected);
        const next = replaceFreeTextCellSession(
          held.state,
          cell.cell.columnIndex,
          cell.cell.rowIndex,
          session
        );
        const nextHeld = {
          ...held,
          state: next,
          activeCell: completedCellTarget(expected, session, next, held.activeCell),
        };
        freeTextRef.current = nextHeld;
        setFreeText(nextHeld);
        installStructured(scope.configuration, next, optionsForJob(job.id), true);
        return;
      }
      const index = current.batch?.activeIndex ?? null;
      const batch = job.kind === "document-batch";
      if (batch) {
        if (singleOnly || index === null || current.batch?.sessions[index] !== expected) return;
      } else if (
        (job.kind !== "text" && job.kind !== "document") ||
        current.review !== expected ||
        current.batch
      )
        return;
      const next = change(expected);
      setState((live) => {
        if (
          live.job?.id !== job.id ||
          live.job.source !== job.source ||
          live.job.policyId !== job.policyId ||
          live.job.currentStep !== "review"
        )
          return live;
        if (batch) {
          if (
            index === null ||
            live.job.kind !== "document-batch" ||
            live.batch?.activeIndex !== index ||
            live.batch.sessions[index] !== expected
          )
            return live;
          const sessions = Object.freeze({ ...live.batch.sessions, [index]: next });
          const updated = recordItemReviewCompletion(live.job, index, canFinalize(next));
          return {
            job: withDerivedBatchReviewState(updated, sessions),
            review: null,
            batch: { ...live.batch, sessions },
          };
        }
        if (live.review !== expected || live.batch) return live;
        return { job: withDerivedReviewState(live.job, next), review: next, batch: null };
      });
    },
    [installStructured, optionsForJob]
  );
  const setNarrativeDeletionMarker = useCallback(
    (expected: ReviewSession, enabled: boolean, policy: PrivacyPolicyId) => {
      if (stateRef.current.job?.kind === "structured") return;
      changeNarrative(expected, policy, (s) => withNarrativeDeletionMarker(s, enabled));
    },
    [changeNarrative]
  );
  const setNarrativeVisitNumbering = useCallback(
    (expected: ReviewSession, enabled: boolean, policy: PrivacyPolicyId) => {
      changeNarrative(
        expected,
        policy,
        (session) => withNarrativeVisitNumbering(session, enabled),
        true
      );
    },
    [changeNarrative]
  );
  const confirmTextDirectDeletions = useCallback(
    (expected: ReviewSession, ids: readonly string[]) =>
      changeNarrative(expected, undefined, (s) => confirmDirectDeletions(s, expected, ids)),
    [changeNarrative]
  );
  const confirmTextSelectedProposals = useCallback(
    (
      expected: ReviewSession,
      ids: readonly string[],
      action: SelectedProposalAction,
      policy: PrivacyPolicyId
    ) =>
      changeNarrative(
        expected,
        policy,
        (s) => confirmSelectedTextProposals(s, expected, ids, action),
        true
      ),
    [changeNarrative]
  );
  const confirmNarrativeAgeBand = useCallback(
    (expected: ReviewSession, id: string, width: AgeBandWidth, policy: PrivacyPolicyId) =>
      changeNarrative(expected, policy, (s) => confirmTextAgeBand(s, expected, id, width, policy)),
    [changeNarrative]
  );
  const confirmTextFalsePositive = useCallback(
    (expected: ReviewSession, id: string, policy: PrivacyPolicyId, reason: string) =>
      changeNarrative(expected, policy, (s) =>
        adjudicateTextFalsePositive(s, expected, id, policy, reason)
      ),
    [changeNarrative]
  );
  const confirmNarrativeExactClinical = useCallback(
    (
      expected: ReviewSession,
      id: string,
      treatment: ExactClinicalTreatment,
      policy: PrivacyPolicyId
    ) =>
      changeNarrative(expected, policy, (s) =>
        confirmExactTextTreatment(s, expected, id, treatment, policy)
      ),
    [changeNarrative]
  );
  const confirmNarrativeLocationTreatment = useCallback(
    (expected: ReviewSession, id: string, action: TextLocationTreatment, policy: PrivacyPolicyId) =>
      changeNarrative(expected, policy, (s) =>
        confirmTextLocationTreatment(s, expected, id, action, policy)
      ),
    [changeNarrative]
  );
  const confirmNarrativeIdentity = useCallback(
    (expected: ReviewSession, input: TextIdentityInput, policy: PrivacyPolicyId, code: string) => {
      if (policy === "standard")
        changeNarrative(
          expected,
          policy,
          (s) => confirmTextIdentityGroup(s, expected, input, policy, code),
          true
        );
    },
    [changeNarrative]
  );
  const confirmNarrativeReferencePlan = useCallback(
    (
      expected: ReviewSession,
      kind: ReferenceKind,
      ids: readonly string[],
      policy: PrivacyPolicyId,
      plan: ReferenceIdentityPlan
    ) =>
      changeNarrative(
        expected,
        policy,
        (s) => confirmReferenceIdentityPlan(s, expected, kind, ids, policy, plan),
        true
      ),
    [changeNarrative]
  );
  const undoNarrativeIdentity = useCallback(
    (expected: ReviewSession, code: string, policy: PrivacyPolicyId) => {
      if (policy === "standard")
        changeNarrative(
          expected,
          policy,
          (s) => undoTextIdentityGroup(s, expected, code, policy),
          true
        );
    },
    [changeNarrative]
  );
  const resetTextDecision = useCallback(
    (expected: ReviewSession, id: string) => {
      if (!expected.decisions[id]) return;
      changeNarrative(expected, undefined, (s) => {
        assertTextIdentityDecisionAllowed(s, id, "pending");
        return applyDecision(s, id, "pending");
      });
    },
    [changeNarrative]
  );

  const addManual = useCallback(
    (detection: ManualDetectionInput) => {
      const current = stateRef.current;
      // REC-03 WU-C: a structured job with free-text state adds the manual
      // detection to the ACTIVE cell's session, then re-derives.
      const held = freeTextRef.current;
      const structuredState = structuredRef.current;
      if (
        current.job?.kind === "structured" &&
        current.job.processing !== "running" &&
        held !== null &&
        structuredState !== null &&
        held.jobId === current.job.id
      ) {
        const outcome = held.activeCell === null ? undefined : held.state.cells[held.activeCell];
        if (outcome === undefined || !outcome.ok) return;
        const session = addManualDetection(outcome.session, detection);
        const nextState = replaceFreeTextCellSession(
          held.state,
          outcome.cell.columnIndex,
          outcome.cell.rowIndex,
          session
        );
        setFreeText({ ...held, state: nextState });
        installStructured(
          structuredState.configuration,
          nextState,
          optionsForJob(current.job.id),
          true
        );
        return;
      }
      if (current.batch) {
        const activeIndex = current.batch.activeIndex;
        const activeSession =
          activeIndex === null ? undefined : current.batch.sessions[activeIndex];
        if (activeIndex === null || !current.job || !activeSession) return;
        const review = addManualDetection(activeSession, detection);
        const updatedJob = recordItemReviewCompletion(
          current.job,
          activeIndex,
          canFinalize(review)
        );
        const sessions = Object.freeze({ ...current.batch.sessions, [activeIndex]: review });
        setState({
          job: withDerivedBatchReviewState(updatedJob, sessions),
          review: null,
          batch: {
            sessions,
            activeIndex,
            sharedContext: current.batch.sharedContext,
          },
        });
        return;
      }
      if (!current.review) return;
      assertTextIdentityManualAllowed(current.review, detection);
      const review = addManualDetection(current.review, detection);
      setState({
        job: current.job ? withDerivedReviewState(current.job, review) : null,
        review,
        batch: null,
      });
    },
    [installStructured, optionsForJob]
  );

  /**
   * Change the viewed batch document (T17 #21 SD-5). This is the ONLY batch
   * navigation entry: it writes the active index and nothing else — the job
   * object and every per-item session are left untouched, so viewing a
   * document can never mark it reviewed (FUNC-002). A no-op without a batch.
   */
  const selectDocument = useCallback((index: number | null) => {
    setState((current) =>
      current.batch ? { ...current, batch: { ...current.batch, activeIndex: index } } : current
    );
  }, []);

  /**
   * Batch failure recovery (#78, REC-06): contextual in-place retry of ONE
   * retryable failed item against the RETAINED shared cross-document context.
   *
   * Fail-closed entry conditions (all checked before any mutation): the
   * rendered job id AND the captured policy authority must still match the
   * CURRENT job (a stale action can never target a replaced Job or a replaced
   * policy authority — #78 correction F3 pins BOTH at capture time), the
   * batch state must exist, the domain must classify the item as retryable
   * ({@link isBatchItemRetryable}: a processing failure with retained text,
   * not removed, not `policy-unsupported`), and a shared context must be
   * retained (no context ⇒ no retry — never a fresh/inconsistent context).
   * A second overlapping retry for the same job is refused (double-fire
   * guard; the in-flight ref resets when the attempt settles).
   *
   * Every refusal — including a start/outcome dropped by a concurrent job or
   * policy replacement — is reported as `{ kind: "refused" }` with ZERO
   * mutation (#78 correction F2): a refused call is never conflated with an
   * attempt that settled, so callers cannot announce a refusal as success.
   *
   * The started attempt is installed atomically (guarded by the SAME job id
   * AND the captured policy), the engine runs OUTSIDE any state updater, and
   * the outcome is installed in one atomic write guarded by the existing
   * `jobStillCurrent()` rule (same job id AND same policy — a policy change
   * mid-retry drops the stale outcome with zero mutation). Success records
   * `recordItemProcessed`, installs ONLY that item's session, applies the
   * normal zero-pending `recordItemReviewCompletion` rule, promotes the
   * returned context to the retained shared context and re-derives the batch
   * review state; failure (including a throwing engine load) classifies the
   * failure and records `recordItemFailed`, returning the item to a truthful
   * `error` with its typed failure — never a silent `queued`/`processing`
   * zombie. Every outcome write goes through
   * {@link withDerivedBatchReviewState}, so `review.complete` and both output
   * flags stay one authority.
   */
  const retryBatchItem = useCallback(
    async (
      jobId: string,
      policyId: PrivacyPolicyId,
      index: number,
      options?: { engineLoader?: BatchEngineLoader }
    ): Promise<BatchItemRetryResult> => {
      const current = stateRef.current;
      const job = current.job;
      if (job === null || job.id !== jobId || job.policyId !== policyId || current.batch === null) {
        return { kind: "refused" };
      }
      if (retryInFlightRef.current === jobId) return { kind: "refused" };
      if (current.batch.sharedContext === null) return { kind: "refused" };
      // Out-of-range (or malformed) indexes are a refusal at the bridge entry;
      // the domain guard below stays the authority for genuine state refusals.
      const files = job.source.type === "files" ? job.source.files : [];
      if (!Number.isInteger(index) || index < 0 || index >= files.length) {
        return { kind: "refused" };
      }
      if (!isBatchItemRetryable(job, index)) return { kind: "refused" };
      const started = beginBatchItemRetry(job, index);
      // #78 correction F3: the policy authority captured when the action was
      // offered (the rendered job's policy) is pinned here and is the ONLY
      // policy the whole attempt may start or install under.
      const startPolicyId = policyId;
      const sharedContextAtStart = current.batch.sharedContext;
      const jobStillCurrent = (): boolean => {
        const latest = stateRef.current.job;
        return latest !== null && latest.id === jobId && latest.policyId === startPolicyId;
      };
      retryInFlightRef.current = jobId;
      try {
        // Atomically install the explicitly started processing attempt; a
        // job/policy replacement between the snapshot and this commit drops
        // the start (and the whole attempt) with zero mutation.
        setState((state) =>
          state.job !== null && state.job.id === jobId && state.job.policyId === startPolicyId
            ? { ...state, job: started }
            : state
        );
        if (!jobStillCurrent()) return { kind: "refused" };

        let outcome: BatchItemProcessing;
        try {
          const engine = await (options?.engineLoader ?? engineLoader)();
          outcome = await processBatchItem(started, index, sharedContextAtStart, engine);
        } catch (error) {
          // A throwing engine load is a classified processing failure like
          // any other: the item returns to a truthful `error` state. The
          // outcome FILE is computed from the `started` snapshot, but the
          // install rebases onto the CURRENT job (#78): the attempt owns only
          // its own item, so mutations recorded on OTHER items while the
          // retry was in flight are never silently reverted.
          if (!jobStillCurrent()) return { kind: "refused" };
          const failure = classifyProcessingFailure(error);
          const failedJob = rebaseRunOutcomeFiles(started, started, stateRef.current.job!, {
            [index]: itemFileOf(recordItemFailed(started, index, failure), index),
          });
          setState((state) => (jobStillCurrent() ? { ...state, job: failedJob } : state));
          return { kind: "settled", failure };
        }
        if (!jobStillCurrent()) return { kind: "refused" };

        // #78 (React commit semantics): the outcome FILE for the retried item
        // is computed from the `started` snapshot — exactly like the batch
        // `startReview` path, which computes `run.job` from `begun`. The
        // `jobStillCurrent()` guard (same job id AND same policy) is the
        // staleness boundary for the atomic outcome install, and the install
        // REBASES onto the current job (#78): the attempt owns only its own
        // item, so mutations recorded on other items mid-retry survive.
        if (!outcome.ok) {
          const failedJob = rebaseRunOutcomeFiles(started, started, stateRef.current.job!, {
            [index]: itemFileOf(recordItemFailed(started, index, outcome.failure), index),
          });
          setState((state) => (jobStillCurrent() ? { ...state, job: failedJob } : state));
          return { kind: "settled", failure: outcome.failure };
        }
        // Success: exactly this item's outcome, in one atomic write. The
        // retained shared context is replaced by the promoted returned
        // context, so a later retry stays consistent with this document too.
        let outcomeJob = recordItemProcessed(started, index);
        if (canFinalize(outcome.session)) {
          outcomeJob = recordItemReviewCompletion(outcomeJob, index, true);
        }
        const derivedJob = rebaseRunOutcomeFiles(started, started, stateRef.current.job!, {
          [index]: itemFileOf(outcomeJob, index),
        });
        const nextSessions = Object.freeze({
          ...(stateRef.current.batch?.sessions ?? {}),
          [index]: outcome.session,
        });
        const nextSharedContext = promoteToSharedContext(outcome.context);
        setState((state) =>
          jobStillCurrent() && state.batch !== null
            ? {
                job: withDerivedBatchReviewState(derivedJob, nextSessions),
                review: null,
                batch: {
                  sessions: nextSessions,
                  activeIndex: state.batch.activeIndex,
                  sharedContext: nextSharedContext,
                },
              }
            : state
        );
        return { kind: "settled", failure: null };
      } finally {
        if (retryInFlightRef.current === jobId) retryInFlightRef.current = null;
      }
    },
    [engineLoader]
  );

  /**
   * Batch failure recovery (#78, REC-06): apply the confirmed removal of one
   * failed item. The confirm/cancel interaction lives in the component; this
   * entry point runs only on Confirm. It verifies the rendered job id AND the
   * captured policy authority (a stale action can never mutate a replaced Job
   * or a policy-replaced job — #78 correction F3), applies the domain
   * transition and re-derives the batch review state in ONE atomic write.
   * Cancel never reaches this path, so it is zero mutation by construction.
   */
  const removeBatchItemAction = useCallback(
    (jobId: string, policyId: PrivacyPolicyId, index: number): void => {
      const current = stateRef.current;
      if (current.job === null || current.job.id !== jobId || current.job.policyId !== policyId) {
        return;
      }
      const job = withDerivedBatchReviewState(
        removeBatchItem(current.job, index),
        current.batch?.sessions ?? null
      );
      setState((state) =>
        state.job !== null && state.job.id === jobId && state.job.policyId === policyId
          ? { ...state, job }
          : state
      );
    },
    []
  );

  /**
   * Batch failure recovery (#78, REC-06): acknowledge the current typed
   * failure of one active failed item ("seen", never "resolved"). Same
   * job-id + captured-policy guard and atomic re-derivation as the removal
   * above; the item stays `error` and its blocker stays active.
   */
  const acknowledgeBatchItemErrorAction = useCallback(
    (jobId: string, policyId: PrivacyPolicyId, index: number): void => {
      const current = stateRef.current;
      if (current.job === null || current.job.id !== jobId || current.job.policyId !== policyId) {
        return;
      }
      const job = withDerivedBatchReviewState(
        acknowledgeBatchItemError(current.job, index),
        current.batch?.sessions ?? null
      );
      setState((state) =>
        state.job !== null && state.job.id === jobId && state.job.policyId === policyId
          ? { ...state, job }
          : state
      );
    },
    []
  );

  /**
   * Run the structured free-text review loop (REC-03 WU-C): every non-blank
   * `process-as-text` cell is processed in row-major order through the
   * productive engine under the Job's own policy with one shared context,
   * and the resulting cell sessions are installed as domain state. This is
   * the structured counterpart of {@link startReview}: an explicit,
   * reviewer-triggered run — never automatic, never an auto-accept shortcut.
   *
   * With no routed cells the held state is cleared and the gate re-derives.
   * A rejected engine load is a classified processing failure recorded on
   * the job (never an unhandled rejection). A policy change between run
   * start and install drops the stale outcome instead of certifying review
   * under the wrong policy (same async-gap guard as the single path).
   */
  const runStructuredFreeTextReview = useCallback(
    async (options: BatchReviewRunOptions = {}): Promise<ProcessingFailure | null> => {
      const current = stateRef.current;
      const structuredState = structuredRef.current;
      if (
        !current.job ||
        current.job.kind !== "structured" ||
        structuredState === null ||
        structuredState.jobId !== current.job.id
      ) {
        return null;
      }
      const job = current.job;
      const inFlight = freeTextAttemptRef.current;
      if (
        job.processing === "running" ||
        (inFlight?.jobId === job.id &&
          inFlight.policy === job.policyId &&
          inFlight.source === job.source)
      )
        return null;
      const configuration = structuredState.configuration;
      if (enumerateFreeTextCells(configuration).length === 0) {
        // SPEC-2: a routed `process-as-text` column whose current cells are
        // all blank has no required session. Install a current EMPTY state
        // (same policy, same cell set) so preparation can reach `ready`
        // instead of blocking forever; when no column is routed, clearing to
        // `null` remains the exact behavior.
        const hasRoutedColumns = configuration.columns.some(
          (column) => column.effectiveAction === "process-as-text"
        );
        const emptyState = hasRoutedColumns ? createEmptyFreeTextState(job.id, job.policyId) : null;
        setFreeText(
          emptyState === null ? null : { jobId: job.id, state: emptyState, activeCell: null }
        );
        installStructured(configuration, emptyState, optionsForJob(job.id), true);
        return null;
      }
      const attempt = { jobId: job.id, policy: job.policyId, source: job.source };
      freeTextAttemptRef.current = attempt;
      const jobStillCurrent = (): boolean => {
        const latest = stateRef.current.job;
        if (latest === null || freeTextAttemptRef.current !== attempt) return false;
        return (
          latest.id === job.id &&
          latest.policyId === job.policyId &&
          latest.source === job.source &&
          clinicalScopeRef.current?.configuration === configuration
        );
      };
      const discardStale = () => {
        const failure: ProcessingFailure = {
          code: "processing-failed",
          message:
            "La configuración cambió durante el procesamiento. Vuelve a procesar las celdas vigentes.",
        };
        setState((state) =>
          state.job?.id === job.id &&
          state.job.policyId === job.policyId &&
          state.job.source === job.source &&
          state.job.processing === "running"
            ? { ...state, job: failProcessing(state.job, failure) }
            : state
        );
      };
      freeTextRef.current = null;
      setFreeText(null);
      installStructured(configuration, null, optionsForJob(job.id), true);
      setState((state) =>
        state.job?.id === job.id &&
        state.job.policyId === job.policyId &&
        state.job.source === job.source
          ? { ...state, job: beginStructuredCellProcessing(state.job) }
          : state
      );

      try {
        const engine = await (options.engineLoader ?? engineLoader)();
        const produced = await processStructuredFreeTextCells({
          jobId: job.id,
          jobName: job.name,
          policyId: job.policyId,
          configuration,
          engine,
        });
        if (!jobStillCurrent()) {
          if (freeTextAttemptRef.current === attempt) discardStale();
          return null;
        }
        setFreeText({
          jobId: job.id,
          state: produced,
          activeCell:
            nextStructuredReviewCell(produced, -1) ?? (produced.cells.length > 0 ? 0 : null),
        });
        installStructured(configuration, produced, optionsForJob(job.id), true);
        setState((state) =>
          state.job?.id === job.id &&
          state.job.policyId === job.policyId &&
          state.job.source === job.source &&
          state.job.processing === "running"
            ? { ...state, job: completeProcessing(state.job) }
            : state
        );
        return null;
      } catch (error) {
        if (!jobStillCurrent()) {
          if (freeTextAttemptRef.current === attempt) discardStale();
          return null;
        }
        const failure = classifyProcessingFailure(error);
        setState((state) => {
          if (
            state.job?.id !== job.id ||
            state.job.policyId !== job.policyId ||
            state.job.source !== job.source ||
            state.job.processing !== "running"
          )
            return state;
          return { ...state, job: failProcessing(state.job, failure) };
        });
        return failure;
      } finally {
        if (freeTextAttemptRef.current === attempt) freeTextAttemptRef.current = null;
      }
    },
    [engineLoader, installStructured, optionsForJob]
  );

  /**
   * Change the free-text cell under review (REC-03 WU-C navigation). This is
   * the ONLY cell-navigation entry: it writes the active position and
   * nothing else — the job object and every cell session are left untouched,
   * so viewing a cell can never mark it reviewed. A no-op without free-text
   * state; out-of-range positions are refused.
   */
  const selectFreeTextCell = useCallback((position: number | null) => {
    const held = freeTextRef.current;
    if (held === null) return;
    if (
      position !== null &&
      (!Number.isInteger(position) || position < 0 || position >= held.state.cells.length)
    ) {
      return;
    }
    setFreeText({ ...held, activeCell: position });
  }, []);

  /**
   * Install the canonical structured configuration built from a parsed grid
   * (T20 #24). Refuses to install onto a non-structured job, so the bridge can
   * never attach structured authority to another job family. A fresh grid
   * starts with the heritage output-options defaults (no patient authority
   * yet, so visit numbering is absent).
   */
  const installStructuredGrid = useCallback(
    (grid: StructuredGrid) => {
      const current = stateRef.current;
      if (!current.job || current.job.kind !== "structured") return;
      const snapshot = Object.freeze({
        headers: Object.freeze([...grid.headers]),
        rows: Object.freeze(grid.rows.map((row) => Object.freeze([...row]))),
      });
      const configuration = createStructuredConfiguration(snapshot);
      const options = createDefaultStructuredOutputOptions(
        configuration.patientId.status === "resolved"
      );
      applyStructuredConfiguration(configuration, options);
    },
    [applyStructuredConfiguration]
  );

  type ManualKeepPrompt = (
    columns: readonly { index: number; header: string; kind: ManualKeepKind }[]
  ) => boolean;
  const applyManualKeepChange = useCallback(
    (
      configuration: StructuredConfiguration,
      prompt?: ManualKeepPrompt,
      reconfirmAll = false
    ): boolean => {
      const current = structuredRef.current,
        job = stateRef.current.job;
      if (!current || job?.kind !== "structured" || current.jobId !== job.id) return false;
      const scope = { jobId: job.id, policyId: job.policyId };
      transferManualKeeps(current.configuration, configuration, scope);
      const priorPending = new Set(pendingManualKeeps(current.configuration, scope));
      const indices = pendingManualKeeps(configuration, scope).filter(
        (i) =>
          reconfirmAll ||
          !priorPending.has(i) ||
          current.configuration.columns[i]?.effectiveClass !==
            configuration.columns[i]?.effectiveClass ||
          current.configuration.columns[i]?.effectiveAction !==
            configuration.columns[i]?.effectiveAction
      );
      if (prompt && indices.length) {
        const inventory = deriveExceptionInventory(configuration);
        if (
          !prompt(
            indices.map((index) => ({
              index,
              header: configuration.grid.headers[index] || "(columna sin nombre)",
              kind: manualKeepKind(configuration, index, inventory.columns[index])!,
            }))
          )
        )
          return false;
        if (
          structuredRef.current !== current ||
          stateRef.current.job !== job ||
          !confirmManualKeeps(configuration, indices, scope)
        )
          return false;
      }
      applyStructuredConfiguration(configuration);
      return true;
    },
    [applyStructuredConfiguration]
  );
  const reconfirmManualKeeps = useCallback(
    (prompt: ManualKeepPrompt): boolean => {
      const current = structuredRef.current;
      if (!current) return false;
      return applyManualKeepChange(Object.freeze({ ...current.configuration }), prompt, true);
    },
    [applyManualKeepChange]
  );

  /** Explicit reviewer override of one structured column's class (domain transition). */
  const overrideStructuredColumn = useCallback(
    (columnIndex: number, columnClass: ColumnClass, prompt?: ManualKeepPrompt) => {
      const current = structuredRef.current;
      if (current === null) return;
      applyManualKeepChange(
        overrideColumnClass(current.configuration, columnIndex, columnClass),
        prompt
      );
    },
    [applyManualKeepChange]
  );

  /**
   * Explicit reviewer choice of one structured column's productive Action
   * (REC-03 WU-B). Goes through the same single bridge as the class
   * override: the canonical frozen configuration is rebuilt and the plan +
   * gate state re-derived together, never a label-only edit.
   */
  const overrideStructuredColumnAction = useCallback(
    (columnIndex: number, action: StructuredAction, prompt?: ManualKeepPrompt) => {
      const current = structuredRef.current;
      if (current === null) return;
      const job = stateRef.current.job;
      if (
        !job ||
        job.kind !== "structured" ||
        current.jobId !== job.id ||
        !ageBandActionAllowed(action, job.policyId)
      )
        return;
      applyManualKeepChange(
        overrideColumnActionConfig(current.configuration, columnIndex, action),
        prompt
      );
    },
    [applyManualKeepChange]
  );

  const chooseStructuredExceptionTreatment = useCallback(
    (columnIndex: number, treatment: ExceptionTreatment) => {
      const current = structuredRef.current;
      const job = stateRef.current.job;
      if (current === null || job === null || job.kind !== "structured" || current.jobId !== job.id)
        return;
      if (!ageBandActionAllowed(treatment, job.policyId)) return;
      applyStructuredConfiguration(
        applyExceptionTreatment(current.configuration, columnIndex, treatment)
      );
    },
    [applyStructuredConfiguration]
  );

  const chooseBulkStructuredExceptionTreatment = useCallback(
    (
      expected: StructuredConfiguration,
      indices: readonly number[],
      treatment: ExceptionTreatment
    ) => {
      const current = structuredRef.current;
      const job = stateRef.current.job;
      if (
        !current ||
        !job ||
        job.kind !== "structured" ||
        current.jobId !== job.id ||
        current.configuration !== expected
      ) {
        throw new Error("La configuración cambió. Revisa la selección vigente.");
      }
      if (!ageBandActionAllowed(treatment, job.policyId))
        throw new Error("Tratamiento no permitido.");
      applyStructuredConfiguration(applyBulkExceptionTreatment(expected, indices, treatment));
    },
    [applyStructuredConfiguration]
  );

  /**
   * Set (or clear with `null`) the single structured patient-ID column
   * authority. REC-04 WU-B heritage rule: acquiring the authority for the
   * first time enables visit numbering by default; releasing it makes the
   * visit column effectively absent; switching authorities keeps the held
   * choice. The typed prefix is never touched by this transition.
   */
  const selectStructuredPatientId = useCallback(
    (header: string | null) => {
      const current = structuredRef.current;
      const job = stateRef.current.job;
      if (current === null || job === null) return;
      const nextConfiguration = selectPatientIdColumn(current.configuration, header);
      const hadAuthority = current.configuration.patientId.status === "resolved";
      const hasAuthority = nextConfiguration.patientId.status === "resolved";
      const held = optionsForJob(job.id);
      const base =
        held ??
        createDefaultStructuredOutputOptions(current.configuration.patientId.status === "resolved");
      const nextOptions: StructuredOutputOptions =
        !hadAuthority && hasAuthority
          ? Object.freeze({ ...base, addVisitNumber: true })
          : !hasAuthority
            ? Object.freeze({ ...base, addVisitNumber: false })
            : base;
      applyStructuredConfiguration(nextConfiguration, nextOptions);
    },
    [applyStructuredConfiguration, optionsForJob]
  );

  /**
   * Store one raw Study-ID prefix choice (REC-04 WU-B). The value is stored
   * verbatim — never sanitized — and an invalid non-blank value blocks
   * preparation fail-closed through the same bridge (explicit invalid state
   * + gate behaviour). A no-op without held structured state.
   */
  const setStructuredStudyIdPrefix = useCallback(
    (raw: string) => {
      const current = structuredRef.current;
      const job = stateRef.current.job;
      if (current === null || job === null) return;
      const held = optionsForJob(job.id);
      if (held === undefined) return;
      if (raw === held.studyIdPrefix) return;
      applyStructuredConfiguration(
        current.configuration,
        Object.freeze({ ...held, studyIdPrefix: raw })
      );
    },
    [applyStructuredConfiguration, optionsForJob]
  );

  /**
   * Store the explicit visit-numbering choice (REC-04 WU-B). Without a
   * patient-ID authority the column is unavailable/effectively absent, so
   * enabling coerces to absent. Output/gate state re-derives in the same
   * transition. A no-op without held structured state.
   */
  const setStructuredAddVisitNumber = useCallback(
    (enabled: boolean) => {
      const current = structuredRef.current;
      const job = stateRef.current.job;
      if (current === null || job === null) return;
      const held = optionsForJob(job.id);
      if (held === undefined) return;
      const hasAuthority = current.configuration.patientId.status === "resolved";
      const next = setAddVisitNumber(held, enabled, hasAuthority);
      if (next === held) return;
      applyStructuredConfiguration(current.configuration, next);
    },
    [applyStructuredConfiguration, optionsForJob]
  );

  /**
   * D-025 C2.2 explicit bulk application: read the CURRENT canonical
   * configuration once through the ref and rebuild it through the canonical
   * all-or-nothing domain transition. A single callback carries the whole
   * batch (never N stale per-column callbacks), the plan/gate re-derive in the
   * same atomic write, and a stale free-text review session is invalidated by
   * the existing bridge rule when the cell set changes.
   */
  const applyStructuredBulkActions = useCallback(
    (columnIndices: readonly number[], action: StructuredBulkAction, prompt?: ManualKeepPrompt) => {
      const current = structuredRef.current;
      if (current === null) return;
      applyManualKeepChange(
        applyStructuredBulkActionsConfig(current.configuration, columnIndices, action),
        prompt
      );
    },
    [applyManualKeepChange]
  );

  /**
   * D-025 C2.3 explicit group classification: read the CURRENT canonical
   * configuration once through the ref and rebuild it through the canonical
   * all-or-nothing group transition (ONE atomic write, never a per-column
   * loop). The group mark keeps the structured export gate closed until the
   * pending aggregated risk evaluation exists; the UI has no bypass.
   */
  const applyStructuredGroupClasses = useCallback(
    (columnIndices: readonly number[], columnClass: ColumnClass) => {
      const current = structuredRef.current;
      if (current === null) return;
      applyStructuredConfiguration(
        applyStructuredBulkClassesConfig(current.configuration, columnIndices, columnClass)
      );
    },
    [applyStructuredConfiguration]
  );

  /**
   * D-025 C2.3 undo of exactly one group snapshot (ONE canonical rebuild).
   * A stale snapshot is refused by the domain instead of overwriting later
   * manual decisions.
   */
  const undoStructuredGroupClasses = useCallback(
    (entries: readonly StructuredBulkClassUndoEntry[]) => {
      const current = structuredRef.current;
      if (current === null) return;
      applyStructuredConfiguration(undoStructuredBulkClassesConfig(current.configuration, entries));
    },
    [applyStructuredConfiguration]
  );

  /**
   * Set (or clear) one column's explicit date role (HARDEN-01 WU-A). Orthogonal
   * to the classification; it is the only thing that can activate T19.
   */
  const setStructuredColumnDateRole = useCallback(
    (columnIndex: number, role: StructuredDateRole) => {
      const current = structuredRef.current;
      if (current === null) return;
      applyStructuredConfiguration(
        setStructuredDateRoleConfig(current.configuration, columnIndex, role)
      );
    },
    [applyStructuredConfiguration]
  );

  const currentJobId = state.job?.id ?? null;
  /**
   * Batch failure recovery (#78, REC-06): whether the CURRENT job's bridge
   * batch state retains a shared processing context. The component gate for
   * offering `Reintentar` (with the domain's `isBatchItemRetryable`); the
   * context itself is never exposed to components.
   */
  const batchRetryContextAvailable =
    state.batch !== null && state.batch.sharedContext !== null && state.job !== null;
  const heldStructuredOptions =
    structuredOptions !== null && structuredOptions.jobId === currentJobId
      ? structuredOptions.options
      : null;
  /**
   * The held raw prefix resolved ONCE per options change to the typed
   * resolution discriminated union (SM-2): the invalid state is represented
   * by the resolved typed value, not a bare re-derived string. No
   * per-render re-computation of `resolveStudyIdPrefix`.
   */
  const heldPrefixResolution: StudyIdPrefixResolution | null = useMemo(
    () =>
      heldStructuredOptions === null
        ? null
        : resolveStudyIdPrefix(heldStructuredOptions.studyIdPrefix),
    [heldStructuredOptions]
  );
  /**
   * Exact invalid-prefix reason, or `null` while it resolves, derived
   * directly from the typed resolution rather than re-running resolution.
   */
  const heldPrefixInvalid =
    heldPrefixResolution !== null && heldPrefixResolution.status === "invalid"
      ? heldPrefixResolution.reason
      : null;

  return {
    job: state.job,
    review: state.review,
    batchSessions: state.batch ? state.batch.sessions : null,
    batchActiveIndex: state.batch ? state.batch.activeIndex : null,
    structured,
    clinicalPreservation: currentClinicalPreservationDecision(structured, clinicalPreservation),
    exactStructuredDecisions: structured
      ? exactStructuredDecisions.filter((r) => validateExactStructuredTreatment(structured, r))
      : [],
    confirmExactStructuredClinical,
    undoExactStructuredClinical,
    undoClinicalPreservation,

    confirmClinicalPreservation,
    clinicalReconfirmationChoices,
    applyRecommendedClinicalTreatments,
    invalidateClinicalPreservation,
    /**
     * Job-scoped structured output options (REC-04 WU-B, D-022), or `null`
     * while no structured job holds them. Domain state — never label-only —
     * so Configure controls and Export/gate reads share one authority.
     */
    structuredOptions: heldStructuredOptions,
    /**
     * The held raw prefix as its resolved typed discriminated union (SM-2):
     * `valid` carries the effective token, `invalid` carries the exact
     * refusal reason. `null` while no structured job holds options. The
     * invalid state is represented by this resolved value, never a bare
     * re-derived string.
     */
    structuredPrefixResolution: heldPrefixResolution,
    /**
     * Exact invalid-prefix reason for the held raw prefix, or `null` while
     * it resolves — derived from {@link structuredPrefixResolution} at this
     * clean boundary. The preparation blocks with the same reason; the
     * export gate stays closed until the prefix is fixed.
     */
    structuredPrefixInvalid: heldPrefixInvalid,
    /**
     * Job-scoped structured free-text review state (REC-03 WU-C), or `null`
     * while no current processed state exists for this job. The active cell
     * position is the row-major queue index under review (or `null`).
     */
    structuredFreeText:
      freeText !== null && state.job !== null && freeText.jobId === state.job.id
        ? freeText.state
        : null,
    structuredFreeTextActive:
      freeText !== null && state.job !== null && freeText.jobId === state.job.id
        ? freeText.activeCell
        : null,
    create,
    clear,
    navigate,
    advance,
    updatePolicy,
    beginBatchItemRead,
    recordBatchItemRead,
    startReview,
    decide,
    confirmTextDirectDeletions,
    setNarrativeDeletionMarker,
    setNarrativeVisitNumbering,
    confirmTextSelectedProposals,
    confirmNarrativeAgeBand,
    confirmNarrativeExactClinical,
    confirmTextFalsePositive,
    confirmNarrativeLocationTreatment,
    confirmNarrativeIdentity,
    confirmNarrativeReferencePlan,
    undoNarrativeIdentity,
    resetTextDecision,
    addManual,
    selectDocument,
    /**
     * Batch failure recovery (#78): contextual in-place retry of one
     * retryable failed item against the retained shared context. See the
     * implementation contract above for the fail-closed entry conditions.
     */
    retryBatchItem,
    /** Batch failure recovery (#78): confirmed removal of one failed item. */
    removeBatchItem: removeBatchItemAction,
    /** Batch failure recovery (#78): acknowledgement of one failed item. */
    acknowledgeBatchItemError: acknowledgeBatchItemErrorAction,
    /** Whether the current batch retains the shared retry context (#78). */
    batchRetryContextAvailable,
    runStructuredFreeTextReview,
    selectFreeTextCell,
    installStructuredGrid,
    overrideStructuredColumn,
    overrideStructuredColumnAction,
    reconfirmManualKeeps,
    chooseStructuredExceptionTreatment,
    chooseBulkStructuredExceptionTreatment,
    applyStructuredBulkActions,
    applyStructuredGroupClasses,
    undoStructuredGroupClasses,
    selectStructuredPatientId,
    setStructuredStudyIdPrefix,
    setStructuredAddVisitNumber,
    setStructuredColumnDateRole,
  };
}
