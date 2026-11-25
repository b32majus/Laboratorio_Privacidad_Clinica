import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, it, expect } from "vitest";
import { useJobSession } from "../useJobSession";
import { getPendingDetections } from "../review/review-domain";
import { batchClinicalOutputReady } from "./batch-authorization.d026";
import { deriveBatchSafeDocuments } from "../export/batchSafeDeliverables";
afterEach(cleanup);
async function setup() {
  const { result } = renderHook(() => useJobSession());
  const a = "Paciente de 47 años. Control estable.",
    b = "Paciente de 64 años. Control estable.";
  act(() =>
    result.current.create({
      type: "files",
      files: [
        { name: "a.txt", extension: "txt" },
        { name: "b.txt", extension: "txt" },
      ],
    })
  );
  for (const [index, text] of [a, b].entries()) {
    act(() => result.current.beginBatchItemRead(index));
    act(() => result.current.recordBatchItemRead(index, { ok: true, extractedText: text }));
  }
  act(() => result.current.navigate("configure"));
  act(() => result.current.navigate("review"));
  await act(async () => {
    await result.current.startReview();
  });
  return result;
}
describe("F2b clinical treatment transactions", () => {
  it("confirms age only for active exact session and revokes permission on undo", async () => {
    const r = await setup(),
      a = r.current.batchSessions![0],
      b = r.current.batchSessions![1];
    const da = a.detections.find((d) => d.type === "EDAD")!,
      db = b.detections.find((d) => d.type === "EDAD")!;
    act(() => r.current.confirmNarrativeExactClinical(b, db.id, "exact-age", "standard"));
    expect(r.current.batchSessions![1]).toBe(b);
    act(() => r.current.confirmNarrativeExactClinical(a, da.id, "exact-age", "standard"));
    const next = r.current.batchSessions![0];
    expect(next.decisions[da.id]).toMatchObject({ status: "modified", replacement: da.original });
    expect(r.current.batchSessions![1]).toBe(b);
    act(() => r.current.selectDocument(1));
    act(() => r.current.resetTextDecision(next, da.id));
    expect(r.current.batchSessions![0]).toBe(next);
    act(() => r.current.confirmNarrativeAgeBand(b, db.id, 5, "strict"));
    expect(r.current.batchSessions![1]).toBe(b);
    act(() => r.current.confirmNarrativeAgeBand(b, db.id, 5, "standard"));
    expect(r.current.batchSessions![1].decisions[db.id]).toMatchObject({
      status: "modified",
      replacement: "60–64 años",
    });
    for (const i of [0, 1]) {
      act(() => r.current.selectDocument(i));
      for (const d of getPendingDetections(r.current.batchSessions![i]))
        act(() => r.current.decide(d.id, "accepted"));
    }
    expect(batchClinicalOutputReady(r.current.job!, r.current.batchSessions!)).toBe(true);
    expect(
      deriveBatchSafeDocuments(r.current.job!, r.current.batchSessions!).map((d) => d.safeText)
    ).toEqual([
      "Paciente de 47 años. Control estable.",
      "Paciente de 60–64 años. Control estable.",
    ]);
    const current = r.current.batchSessions![1];
    act(() => r.current.resetTextDecision(current, db.id));
    expect(r.current.job!.outputs.safeOutputReady).toBe(false);
    expect(r.current.batchSessions![0]).toBe(next);
  });
  it("refuses a batch identity-group operation rather than allocating colliding codes", async () => {
    const r = await setup(),
      a = r.current.batchSessions![0];
    act(() =>
      r.current.confirmNarrativeIdentity(
        a,
        { referenceId: "invalid", memberIds: ["invalid"] },
        "standard",
        "PAC_001"
      )
    );
    expect(r.current.batchSessions![0]).toBe(a);
  });
});
