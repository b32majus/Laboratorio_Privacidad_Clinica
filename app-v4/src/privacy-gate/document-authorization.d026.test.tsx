import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, describe, it, expect } from "vitest";
import { useJobSession } from "../useJobSession";
import {
  createJob,
  beginProcessing,
  completeProcessing,
  withReviewState,
  type Job,
} from "../domain/job";
import { createReviewSession, applyDecision } from "../review/review-domain";
import {
  bindSingleOutputAvailability,
  deriveOutputAuthorization,
  isConfidentialOutputAvailable,
} from "./output-authorization.d026";
import { deriveSingleResultView } from "../export/singleResultModel";
import { derivePrivacyGateView } from "./privacyGateModel";
afterEach(cleanup);
const source = "Paciente de 47 años.";
function documentJob(extension: string, text: string = source) {
  return completeProcessing(
    beginProcessing(
      createJob({
        type: "files",
        files: [
          {
            name: "sintetico." + extension,
            extension,
            extraction: { status: "extracted", extractedText: text },
          },
        ],
      })
    )
  );
}
describe("D026 F1 narrative documents share exact output authority", () => {
  it.each(["txt", "docx", "pdf"])(
    "refuses foreign, stale, unbound and incompatible %s reviews",
    (ext) => {
      const base = withReviewState(documentJob(ext), { complete: true });
      const pending = createReviewSession({
        originalText: source,
        detections: [
          { type: "EDAD", subtype: "anios", start: 12, end: 19, proposed: "40–49 años" },
        ],
      });
      const accepted = applyDecision(pending, pending.detections[0].id, "accepted");
      const bind = (review: typeof accepted, job: Job = base) => ({
        ...job,
        outputs: bindSingleOutputAvailability(job, review),
      });
      const ready = bind(accepted),
        candidate = { kind: "document" as const, review: accepted };
      expect(deriveOutputAuthorization(ready, candidate).authorized).toBe(true);
      expect(deriveSingleResultView(ready, accepted).safeText).toContain("40–49 años");
      expect(
        deriveOutputAuthorization({ ...ready, outputs: { ...ready.outputs } }, candidate).authorized
      ).toBe(false);
      expect(
        deriveOutputAuthorization({ ...ready, source: documentJob(ext).source }, candidate)
          .authorized
      ).toBe(false);
      const foreign = createReviewSession({ originalText: "Otro documento.", detections: [] });
      expect(
        deriveOutputAuthorization(bind(foreign), { kind: "document", review: foreign }).authorized
      ).toBe(false);
      const restored = applyDecision(accepted, pending.detections[0].id, "restored"),
        blocked = bind(restored);
      expect(
        deriveOutputAuthorization(blocked, { kind: "document", review: restored }).authorized
      ).toBe(false);
      expect(derivePrivacyGateView(blocked, restored).safeOutputReady).toBe(false);
      expect(deriveSingleResultView(blocked, restored).safeText).toBeNull();
      expect(isConfidentialOutputAvailable(blocked, { kind: "document", review: restored })).toBe(
        true
      );
      expect(
        deriveOutputAuthorization(ready, { kind: "document", review: restored }).authorized
      ).toBe(false);
    }
  );
  it("installs the real document session and confirms exact age then revokes on undo", async () => {
    const { result } = renderHook(() => useJobSession());
    act(() =>
      result.current.create({
        type: "files",
        files: [
          {
            name: "sintetico.txt",
            extension: "txt",
            extraction: { status: "extracted", extractedText: source },
          },
        ],
      })
    );
    act(() => result.current.navigate("configure"));
    act(() => result.current.navigate("review"));
    await act(async () => {
      await result.current.startReview();
    });
    const session = result.current.review!,
      d = session.detections.find((d) => d.type === "EDAD")!;
    act(() => result.current.confirmNarrativeExactClinical(session, d.id, "exact-age", "standard"));
    expect(deriveSingleResultView(result.current.job!, result.current.review).safeText).toBe(
      source
    );
    expect(result.current.job?.outputs.safeOutputReady).toBe(true);
    act(() => result.current.resetTextDecision(result.current.review!, d.id));
    expect(result.current.job?.outputs.safeOutputReady).toBe(false);
  });
});
