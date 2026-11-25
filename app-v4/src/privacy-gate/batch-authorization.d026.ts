/** F2: the batch uses the same residual evaluator as single narratives.
 * The manifest has no clinical bytes; its existing item-completion contract
 * remains separate from permission to release any prepared documents.
 */
import { batchSafeSummaryReady, type Job, type OutputAvailability } from "../domain/job";
import { canFinalize, type ReviewSession } from "../review/review-domain";
import {
  assessTextResidualRisk,
  assessNarrativeCollectionOriginals,
  type ResidualRiskReport,
  type RiskFinding,
  type RiskCode,
} from "./residual-risk.d026";
export type BatchSessions = Readonly<Record<number, ReviewSession>>;
type Evidence = {
  readonly jobId: string;
  readonly policy: Job["policyId"];
  readonly source: Job["source"];
  readonly sessions: BatchSessions;
  readonly report: ResidualRiskReport;
  readonly blockedIndices: readonly number[];
};
const bindings = new WeakMap<OutputAvailability, Evidence>();
function inspect(
  job: Job,
  sessions: BatchSessions | null
): { report: ResidualRiskReport; blockedIndices: readonly number[] } | null {
  if (
    job.kind !== "document-batch" ||
    job.processing !== "succeeded" ||
    job.source.type !== "files" ||
    !sessions ||
    !Object.isFrozen(sessions) ||
    !batchSafeSummaryReady(job)
  )
    return null;
  let total = 0,
    inspected = 0,
    complete = true,
    count = 0;
  const included: { index: number; session: ReviewSession }[] = [];
  const findings = new Map<RiskCode, RiskFinding>(),
    blocked: number[] = [];
  for (const [index, file] of job.source.files.entries()) {
    if (file.itemStatus === "error" && file.itemDisposition === "removed") continue;
    const session = sessions[index];
    if (
      file.itemStatus !== "completed" ||
      file.extraction?.status !== "extracted" ||
      !session ||
      session.originalText !== file.extraction.extractedText ||
      !canFinalize(session)
    )
      return null;
    count++;
    included.push({ index, session });
    const risk = assessTextResidualRisk(session, job.policyId);
    total += risk.coverage.total;
    inspected += risk.coverage.inspected;
    complete &&= risk.coverage.complete;
    if (!risk.checksPassed) blocked.push(index);
    for (const f of risk.findings)
      findings.set(
        f.code,
        Object.freeze({ ...f, count: (findings.get(f.code)?.count ?? 0) + f.count })
      );
  }
  if (!count || Object.keys(sessions).length !== count) return null;
  const shared = assessNarrativeCollectionOriginals(
    included.map((e) => e.session),
    job.policyId
  );
  for (const position of shared.blocked) {
    const index = included[position].index;
    if (blocked.includes(index)) continue;
    blocked.push(index);
    const code = "direct-original-retained";
    findings.set(
      code,
      Object.freeze({ code, severity: "blocker", count: (findings.get(code)?.count ?? 0) + 1 })
    );
  }
  if (!shared.complete) {
    complete = false;
    const code = "coverage-incomplete";
    findings.set(
      code,
      Object.freeze({ code, severity: "blocker", count: (findings.get(code)?.count ?? 0) + 1 })
    );
  }
  blocked.sort((a, b) => a - b);

  const report = Object.freeze({
    findings: Object.freeze([...findings.values()]),
    coverage: Object.freeze({ unit: "characters" as const, total, inspected, complete }),
    checksPassed: complete && blocked.length === 0,
  });
  return { report, blockedIndices: Object.freeze(blocked) };
}
export function bindBatchOutputAvailability(
  job: Job,
  sessions: BatchSessions | null
): OutputAvailability {
  const evidence = inspect(job, sessions);
  const outputs = Object.freeze({
    safeOutputReady: evidence?.report.checksPassed === true,
    confidentialAuditReady: evidence !== null,
  });
  if (evidence && sessions)
    bindings.set(
      outputs,
      Object.freeze({
        jobId: job.id,
        policy: job.policyId,
        source: job.source,
        sessions,
        ...evidence,
      })
    );
  return outputs;
}
export function currentBatchEvidence(job: Job, sessions: BatchSessions | null): Evidence | null {
  const e = bindings.get(job.outputs);
  return e &&
    job.kind === "document-batch" &&
    job.processing === "succeeded" &&
    batchSafeSummaryReady(job) &&
    e.jobId === job.id &&
    e.policy === job.policyId &&
    e.source === job.source &&
    e.sessions === sessions
    ? e
    : null;
}
export function batchClinicalOutputReady(job: Job, sessions: BatchSessions | null): boolean {
  return (
    job.outputs.safeOutputReady && currentBatchEvidence(job, sessions)?.report.checksPassed === true
  );
}
export function batchBoundConfidentialReady(job: Job, sessions: BatchSessions | null): boolean {
  return job.outputs.confidentialAuditReady && currentBatchEvidence(job, sessions) !== null;
}
