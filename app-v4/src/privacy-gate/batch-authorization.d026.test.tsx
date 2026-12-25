import { describe, it, expect, afterEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import {
  beginItemProcessing,
  beginItemRead,
  createJob,
  recordItemProcessed,
  recordItemRead,
  recordItemReviewCompletion,
  withReviewState,
  batchReviewComplete,
  setPolicy,
  type Job,
} from "../domain/job";
import { createReviewSession, applyDecision, getPendingDetections } from "../review/review-domain";
import { deriveBatchSafeDocuments } from "../export/batchSafeDeliverables";
import { deriveBatchResultView, serializeBatchSummaryCsv } from "../export/batchResultModel";
import { derivePrivacyGateView, batchConfidentialAuditReady } from "./privacyGateModel";
import { boundBatchFixture } from "./batch-test-fixtures.d026";
import { batchClinicalOutputReady, currentBatchEvidence } from "./batch-authorization.d026";
import { useJobSession } from "../useJobSession";
afterEach(cleanup);
const a = "Paciente: Persona Alfa. Control estable.",
  b = "Control clínico estable.";
function complete(job: Job, i: number, text: string) {
  return recordItemReviewCompletion(
    recordItemProcessed(
      beginItemProcessing(
        recordItemRead(beginItemRead(job, i), i, { ok: true, extractedText: text }),
        i
      ),
      i
    ),
    i,
    true
  );
}
function setup(second = b, restore = false) {
  const pending = createReviewSession({
    originalText: a,
    detections: [
      {
        type: "NOMBRE",
        start: a.indexOf("Persona Alfa"),
        end: a.indexOf("Persona Alfa") + 12,
        proposed: "PAC_001",
      },
    ],
  });
  const session = applyDecision(
    pending,
    pending.detections[0].id,
    restore ? "restored" : "accepted"
  );
  let job = createJob({
    type: "files",
    files: [
      { name: "a.txt", extension: "txt" },
      { name: "b.txt", extension: "txt" },
    ],
  });
  job = complete(complete(job, 0, a), 1, second);
  job = withReviewState(job, { complete: batchReviewComplete(job) });
  const sessions = { 0: session, 1: createReviewSession({ originalText: second, detections: [] }) };
  return { job: boundBatchFixture(job, sessions), sessions };
}
describe("F2a actual batch document permissions", () => {
  it("binds only exact current sources, processing, policy and session set", () => {
    const { job, sessions } = setup();
    expect(batchClinicalOutputReady(job, sessions)).toBe(true);
    expect(serializeBatchSummaryCsv(job, sessions)).toBe(
      "indice_lote,estado,disposicion\n1,completado,\n2,completado,"
    );
    expect(() => serializeBatchSummaryCsv(job)).toThrow();
    expect(deriveBatchSafeDocuments(job, sessions).map((d) => d.safeText)).toEqual([
      "Paciente: PAC_001. Control estable.",
      b,
    ]);
    expect(derivePrivacyGateView(job, null, sessions).safeOutputReady).toBe(true);
    for (const changed of [
      { ...sessions },
      Object.freeze({ 0: sessions[1], 1: sessions[0] }),
      Object.freeze({ 0: sessions[0] }),
    ]) {
      expect(batchClinicalOutputReady(job, changed)).toBe(false);
      expect(() => deriveBatchSafeDocuments(job, changed)).toThrow();
      expect(() => serializeBatchSummaryCsv(job, changed)).toThrow();
      expect(batchConfidentialAuditReady(job, changed)).toBe(false);
    }
    for (const changed of [
      { ...job, outputs: { ...job.outputs } },
      { ...job, source: { ...job.source } },
      setPolicy(job, "strict"),
      { ...job, processing: "failed" as const },
    ]) {
      expect(batchClinicalOutputReady(changed, sessions)).toBe(false);
    }
  });
  it("blocks a non-active document's restored identifier and keeps Confidential independent", () => {
    const { job, sessions } = setup(b, true);
    expect(job.review.complete).toBe(true);
    expect(currentBatchEvidence(job, sessions)?.blockedIndices).toEqual([0]);
    expect(derivePrivacyGateView(job, sessions[1], sessions).safeOutputReady).toBe(false);
    expect(deriveBatchResultView(job, sessions).blockedMessage).toContain("documentos 1");
    expect(() => deriveBatchSafeDocuments(job, sessions)).toThrow();
    expect(batchConfidentialAuditReady(job, sessions)).toBe(true);
    expect(() => serializeBatchSummaryCsv(job, sessions)).toThrow();
  });
  it("also blocks a known original reintroduced in a different document with no detected spans", () => {
    const { job, sessions } = setup("Referencia: Persona Alfa.");
    expect(currentBatchEvidence(job, sessions)?.blockedIndices).toEqual([1]);
    expect(batchClinicalOutputReady(job, sessions)).toBe(false);
    expect(batchConfidentialAuditReady(job, sessions)).toBe(true);
  });
  it("real hook: scan failure remains a local error; deliberate removal preserves original indices and permits only corrected docs", async () => {
    const { result } = renderHook(() => useJobSession());
    act(() =>
      result.current.create({
        type: "files",
        files: [
          { name: "a.txt", extension: "txt" },
          { name: "sin-capa.pdf", extension: "pdf" },
          { name: "b.txt", extension: "txt" },
        ],
      })
    );
    for (const [index, read] of [
      [0, { ok: true, extractedText: "Paciente: Carmen Sánchez." }],
      [
        1,
        {
          ok: false,
          error: { code: "pdf-no-text-layer", message: "El PDF no contiene capa de texto." },
        },
      ],
      [2, { ok: true, extractedText: "Control estable." }],
    ] as const) {
      act(() => result.current.beginBatchItemRead(index));
      act(() => result.current.recordBatchItemRead(index, read));
    }
    await act(async () => {
      await result.current.startReview();
    });
    act(() => result.current.selectDocument(0));
    for (const d of getPendingDetections(result.current.batchSessions![0]))
      act(() => result.current.decide(d.id, "accepted"));
    expect(result.current.job!.outputs.safeOutputReady).toBe(false);
    const before = result.current.job!;
    act(() => result.current.removeBatchItem(before.id, before.policyId, 1));
    const job = result.current.job!,
      sessions = result.current.batchSessions!;
    expect(batchClinicalOutputReady(job, sessions)).toBe(true);
    expect(deriveBatchSafeDocuments(job, sessions).map((d) => d.batchIndex)).toEqual([1, 3]);
    expect(deriveBatchSafeDocuments(job, sessions)[0].safeText).not.toContain("Carmen Sánchez");
  });
});
