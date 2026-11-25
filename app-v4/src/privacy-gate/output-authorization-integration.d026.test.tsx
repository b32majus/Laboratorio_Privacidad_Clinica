import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import {
  createJob,
  beginProcessing,
  completeProcessing,
  withReviewState,
  type Job,
} from "../domain/job";
import { createReviewSession, applyDecision } from "../review/review-domain";
import { deriveSingleResultView } from "../export/singleResultModel";
import { derivePrivacyGateView } from "./privacyGateModel";
import { ExportStep } from "../export/ExportStep";
import { useJobSession } from "../useJobSession";
import { createStructuredConfiguration } from "../structured/configuration";
import { buildStructuredTransformPlan } from "../structured/transform-plan";
import { prepareStructuredOutput } from "../structured/transformed-dataset";
import {
  bindSingleOutputAvailability,
  bindStructuredOutputAvailability,
  deriveOutputAuthorization,
} from "./output-authorization.d026";
const text = "Paciente: Persona Alfa. Control estable.";
const setup = () => {
  const job = completeProcessing(beginProcessing(createJob({ type: "pasted-text", text })));
  const pending = createReviewSession({
    originalText: text,
    detections: [{ type: "NOMBRE", subtype: "paciente", start: 10, end: 22, proposed: "PAC_001" }],
  });
  const review = applyDecision(pending, pending.detections[0].id, "accepted");
  const base = withReviewState(job, { complete: true });
  const bound: Job = Object.freeze({
    ...base,
    outputs: bindSingleOutputAvailability(base, review),
  });
  const unbound: Job = Object.freeze({
    ...base,
    outputs: Object.freeze({ safeOutputReady: true, confidentialAuditReady: true }),
  });
  return { bound, unbound, review, pending };
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
describe("D026 E1b real consumers", () => {
  it("blocks forged and stale ready flags in Gate and Result even with completed review", () => {
    const { bound, unbound, review } = setup();
    const stale = applyDecision(review, review.detections[0].id, "modified", {
      replacement: "PAC_002",
    });
    expect(derivePrivacyGateView(bound, review).safeOutputReady).toBe(true);
    expect(deriveSingleResultView(bound, review).safeText).toContain("PAC_001");
    for (const [job, s] of [
      [unbound, review],
      [bound, stale],
    ] as const) {
      expect(derivePrivacyGateView(job, s)).toMatchObject({
        complete: true,
        safeOutputReady: false,
      });
      expect(deriveSingleResultView(job, s)).toMatchObject({ state: "blocked", safeText: null });
    }
  });
  it("does not expose Safe preview, copy or download for an unbound completed job", () => {
    const { unbound, review } = setup();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(<ExportStep job={unbound} review={review} />);
    const safe = within(screen.getByRole("region", { name: "Salida preparada · Safe" }));
    expect(safe.queryByRole("region", { name: "Vista previa de salida Safe" })).toBeNull();
    expect(safe.getByRole("button", { name: "Copiar texto preparado" })).toBeDisabled();
    for (const b of safe
      .getAllByRole("button")
      .filter((b) => b.textContent?.includes("Descargar"))) {
      expect(b).toBeDisabled();
      fireEvent.click(b);
    }
    expect(click).not.toHaveBeenCalled();
  });
  it("uses the identical structured authorization in Gate and CSV/XLSX surface", () => {
    const job = createJob({ type: "files", files: [{ name: "synthetic.csv", extension: "csv" }] });
    const configuration = createStructuredConfiguration(
      { headers: ["NHC", "Diagnóstico"], rows: [["P-001", "Asma"]] },
      { selectedPatientIdColumn: "NHC" }
    );
    const plan = buildStructuredTransformPlan(configuration, {
      policyId: job.policyId,
      jobSeed: job.id,
    });
    const preparation = prepareStructuredOutput(configuration, plan);
    const input = { configuration, plan, preparation };
    const candidate = { kind: "structured" as const, ...input };
    const base = withReviewState(job, { complete: true });
    const bound = { ...base, outputs: bindStructuredOutputAvailability(base, candidate) };
    expect(derivePrivacyGateView(bound, null, null, input).safeOutputReady).toBe(true);
    const stale = { ...input, preparation: prepareStructuredOutput(configuration, plan) };
    expect(derivePrivacyGateView(bound, null, null, stale).safeOutputReady).toBe(false);
    const { rerender } = render(<ExportStep job={bound} review={null} structured={input} />);
    const csv = () =>
      screen.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" });
    expect(csv()).toBeEnabled();
    rerender(<ExportStep job={bound} review={null} structured={stale} />);
    expect(csv()).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Descargar salida estructurada segura (.xlsx)" })
    ).toBeDisabled();
  });
  it("real session bridge issues authorization after review and invalidates it on reset and policy change", async () => {
    const { result } = renderHook(() => useJobSession());
    act(() =>
      result.current.create({ type: "pasted-text", text: "Nombre: Carmen Sanchez. NHC: 00012345." })
    );
    act(() => result.current.navigate("configure"));
    act(() => result.current.navigate("review"));
    await act(async () => {
      await result.current.startReview();
    });
    const pending = result.current.review!;
    for (const d of pending.detections.filter((d) => d.requiresReview))
      act(() => result.current.decide(d.id, "accepted"));
    const job = result.current.job!,
      review = result.current.review!;
    expect(deriveOutputAuthorization(job, { kind: "text", review }).authorized).toBe(true);
    expect(deriveSingleResultView(job, review).state).toBe("ready");
    act(() => result.current.resetTextDecision(review, review.detections[0].id));
    expect(
      deriveOutputAuthorization(result.current.job!, {
        kind: "text",
        review: result.current.review,
      }).authorized
    ).toBe(false);
    expect(
      deriveOutputAuthorization(result.current.job!, { kind: "text", review }).authorized
    ).toBe(false);
    act(() => result.current.updatePolicy("strict"));
    expect(result.current.review).toBeNull();
    expect(result.current.job?.outputs.safeOutputReady).toBe(false);
  });
});
