/** D026 E1a: bind existing readiness to the exact in-memory inputs. This is
 * not an anonymity assessment, a user confirmation, or a new review engine.
 * Only the state bridge creates bindings. The non-enumerable symbol keeps
 * reference-only evidence outside the serializable Job/output shape; the
 * existing readiness booleans remain derived mirrors, never proof alone.
 * No new treatments or output channels are enabled here. */
import type { Job, OutputAvailability } from "../domain/job";
import { canFinalize, jobSourceText, type ReviewSession } from "../review/review-domain";
import type { StructuredConfiguration } from "../structured/configuration";
import type { StructuredTransformPlan } from "../structured/transform-plan";
import {
  getClinicalCandidateAssessment,
  isActivatedClinicalPreparation,
  isCanonicalStructuredPreparation,
  type StructuredOutputPreparation,
  type ClinicalCandidateAssessment,
} from "../structured/transformed-dataset";
import {
  assessTextResidualRisk,
  assessStructuredResidualRisk,
  type ResidualRiskReport,
} from "./residual-risk.d026";
export type AuthorizationCandidate =
  | { readonly kind: "text"; readonly review: ReviewSession | null }
  | { readonly kind: "document"; readonly review: ReviewSession | null }
  | {
      readonly kind: "structured";
      readonly configuration: StructuredConfiguration;
      readonly plan: StructuredTransformPlan;
      readonly preparation: StructuredOutputPreparation;
    };
type Binding = {
  readonly jobId: string;
  readonly policyId: Job["policyId"];
  readonly source: Job["source"];
  readonly candidate: AuthorizationCandidate;
  readonly residualRisk: ResidualRiskReport | null;
  readonly candidateAssessment: ClinicalCandidateAssessment | null;
};
const BINDING: unique symbol = Symbol("d026-output-binding");
type BoundAvailability = OutputAvailability & { readonly [BINDING]?: Binding };
export type OutputBlocker =
  | "review-incomplete"
  | "unbound-output"
  | "stale-output"
  | "readiness-mismatch"
  | "processing-incomplete"
  | "unsupported-kind"
  | "residual-risk-unresolved"
  | "noncanonical-preparation";
export type OutputAuthorization = {
  readonly reviewComplete: boolean;
  readonly authorized: boolean;
  readonly blockers: readonly OutputBlocker[];
  readonly residualRisk: ResidualRiskReport | null;
  readonly candidateAssessment: ClinicalCandidateAssessment | null;
};
function sameCandidate(a: AuthorizationCandidate, b: AuthorizationCandidate): boolean {
  if (a.kind !== "structured" && b.kind !== "structured")
    return a.kind === b.kind && a.review === b.review;
  return (
    a.kind === "structured" &&
    b.kind === "structured" &&
    a.configuration === b.configuration &&
    a.plan === b.plan &&
    a.preparation === b.preparation
  );
}
function belongsToJob(job: Job, candidate: AuthorizationCandidate): boolean {
  if (job.kind !== candidate.kind) return false;
  if (candidate.kind !== "structured")
    return candidate.review !== null && candidate.review.originalText === jobSourceText(job);
  return candidate.plan.jobSeed === job.id && candidate.plan.policyId === job.policyId;
}
function reviewComplete(candidate: AuthorizationCandidate): boolean {
  return candidate.kind !== "structured"
    ? candidate.review !== null && canFinalize(candidate.review)
    : candidate.preparation.status === "ready" &&
        (!candidate.plan.columns.some(
          (c) =>
            c.disposition.kind === "preserve-clinical-pending" ||
            c.disposition.kind === "preserve-exact-pending"
        ) ||
          isActivatedClinicalPreparation(
            candidate.configuration,
            candidate.plan,
            candidate.preparation
          ));
}
function hasCanonicalPreparation(candidate: AuthorizationCandidate): boolean {
  return (
    candidate.kind !== "structured" ||
    candidate.preparation.status !== "ready" ||
    isCanonicalStructuredPreparation(candidate.configuration, candidate.plan, candidate.preparation)
  );
}
function assessBoundCandidate(
  job: Job,
  candidate: AuthorizationCandidate
): {
  residualRisk: ResidualRiskReport | null;
  candidateAssessment: ClinicalCandidateAssessment | null;
} {
  if (candidate.kind !== "structured")
    return {
      residualRisk:
        candidate.review && canFinalize(candidate.review)
          ? assessTextResidualRisk(candidate.review, job.policyId)
          : null,
      candidateAssessment: null,
    };
  const assessment = getClinicalCandidateAssessment(
    candidate.configuration,
    candidate.plan,
    candidate.preparation
  );
  return {
    residualRisk:
      assessment?.report ??
      (candidate.preparation.status === "ready" && hasCanonicalPreparation(candidate)
        ? assessStructuredResidualRisk(
            candidate.configuration,
            candidate.plan,
            candidate.preparation.output.safe
          )
        : null),
    candidateAssessment: assessment,
  };
}
function bind(
  job: Job,
  candidate: AuthorizationCandidate,
  confidentialAuditReady: boolean
): OutputAvailability {
  const evidence = belongsToJob(job, candidate)
    ? assessBoundCandidate(job, candidate)
    : { residualRisk: null, candidateAssessment: null };
  const available =
    belongsToJob(job, candidate) &&
    hasCanonicalPreparation(candidate) &&
    reviewComplete(candidate) &&
    evidence.residualRisk?.checksPassed === true;
  const output: BoundAvailability = { safeOutputReady: available, confidentialAuditReady };
  if (belongsToJob(job, candidate))
    Object.defineProperty(output, BINDING, {
      value: Object.freeze({
        jobId: job.id,
        policyId: job.policyId,
        source: job.source,
        candidate: Object.freeze({ ...candidate }),
        ...evidence,
      }),
      enumerable: false,
      writable: false,
      configurable: false,
    });
  return Object.freeze(output);
}
export function bindSingleOutputAvailability(job: Job, review: ReviewSession): OutputAvailability {
  if (job.kind !== "text" && job.kind !== "document")
    return Object.freeze({ safeOutputReady: false, confidentialAuditReady: false });
  const candidate = { kind: job.kind, review };
  return bind(job, candidate, belongsToJob(job, candidate));
}
export function bindStructuredOutputAvailability(
  job: Job,
  candidate: Extract<AuthorizationCandidate, { kind: "structured" }>,
  confidentialEnabled = true
): OutputAvailability {
  return bind(
    job,
    candidate,
    confidentialEnabled &&
      belongsToJob(job, candidate) &&
      hasCanonicalPreparation(candidate) &&
      reviewComplete(candidate)
  );
}
/** The exact current binding, shared by both independent output checks. */
export function isOutputBindingCurrent(job: Job, candidate: AuthorizationCandidate): boolean {
  const binding = (job.outputs as BoundAvailability)[BINDING];
  return (
    !!binding &&
    binding.jobId === job.id &&
    binding.policyId === job.policyId &&
    binding.source === job.source &&
    sameCandidate(binding.candidate, candidate) &&
    belongsToJob(job, candidate) &&
    hasCanonicalPreparation(candidate)
  );
}
export function isConfidentialOutputAvailable(
  job: Job,
  candidate: AuthorizationCandidate
): boolean {
  if (!job.outputs.confidentialAuditReady || !isOutputBindingCurrent(job, candidate)) return false;
  if (candidate.kind !== "structured")
    return job.processing === "succeeded" && candidate.review !== null;
  return (
    reviewComplete(candidate) &&
    job.review?.complete === true &&
    (job.processing === "idle" || job.processing === "succeeded")
  );
}
/** No permission is cached: every read uses the current inputs and exact
 * binding. Single documents share the narrative authority; batches are next. */
export function deriveOutputAuthorization(
  job: Job,
  candidate: AuthorizationCandidate
): OutputAuthorization {
  const complete = reviewComplete(candidate),
    blockers: OutputBlocker[] = [];
  if (job.kind !== candidate.kind) blockers.push("unsupported-kind");
  if (!hasCanonicalPreparation(candidate)) blockers.push("noncanonical-preparation");
  if (!complete) blockers.push("review-incomplete");
  const binding = (job.outputs as BoundAvailability)[BINDING];
  if (!binding) blockers.push("unbound-output");
  else if (!isOutputBindingCurrent(job, candidate)) blockers.push("stale-output");
  if (
    candidate.kind !== "structured"
      ? job.processing !== "succeeded"
      : !(job.processing === "idle" || job.processing === "succeeded")
  )
    blockers.push("processing-incomplete");
  const currentBinding = isOutputBindingCurrent(job, candidate) ? binding : null;
  const riskAllowed = currentBinding?.residualRisk?.checksPassed === true;
  if (complete && currentBinding && !riskAllowed) blockers.push("residual-risk-unresolved");
  const expectedReady =
    complete && (!currentBinding || riskAllowed) && hasCanonicalPreparation(candidate);
  if (job.review?.complete !== complete || job.outputs.safeOutputReady !== expectedReady)
    blockers.push("readiness-mismatch");

  return Object.freeze({
    residualRisk: currentBinding?.residualRisk ?? null,
    candidateAssessment: currentBinding?.candidateAssessment ?? null,
    reviewComplete: complete,
    authorized: blockers.length === 0,
    blockers: Object.freeze(blockers),
  });
}
