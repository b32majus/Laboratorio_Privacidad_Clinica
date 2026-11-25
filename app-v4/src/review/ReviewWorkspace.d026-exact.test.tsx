import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { useJobSession } from "../useJobSession";
import { ReviewWorkspace } from "./ReviewWorkspace";
import { confirmedExactTextTreatment } from "./text-exact-clinical.d026";
import { deriveSingleResultView } from "../export/singleResultModel";
import { derivePrivacyGateView } from "../privacy-gate/privacyGateModel";
afterEach(cleanup);
describe("D026 E3b exact treatment visible and real session authority", () => {
  it.each(["standard", "external-ai"] as const)(
    "requires an explicit choice and confirmation, retains the value, authorizes checked Safe and reopens on undo (%s)",
    async (policy) => {
      const { result } = renderHook(() => useJobSession());
      act(() => result.current.create({ type: "pasted-text", text: "Paciente de 47 años." }));
      act(() => result.current.updatePolicy(policy));
      act(() => result.current.navigate("configure"));
      act(() => result.current.navigate("review"));
      await act(async () => {
        await result.current.startReview();
      });
      const first = result.current.review!,
        id = first.detections.find((d) => d.type === "EDAD")!.id;
      const draw = () => (
        <ReviewWorkspace
          session={result.current.review!}
          clinicalExceptions
          policyId={result.current.job!.policyId}
          onDecide={result.current.decide}
          onAddManual={result.current.addManual}
          onConfirmDirectDeletions={result.current.confirmTextDirectDeletions}
          onConfirmExactClinical={result.current.confirmNarrativeExactClinical}
          onResetDecision={result.current.resetTextDecision}
        />
      );
      const v = render(draw()),
        inspector = () =>
          within(screen.getByRole("complementary", { name: "Inspector del hallazgo" }));
      const select = () =>
        inspector().getByRole("combobox", { name: "Conservación clínica exacta" });
      const confirm = () =>
        inspector().getByRole("button", {
          name: "Confirmar conservación clínica",
        });
      expect(select()).toHaveValue("");
      expect(confirm()).toBeDisabled();
      fireEvent.change(select(), { target: { value: "exact-age" } });
      expect(result.current.review).toBe(first);
      fireEvent.click(confirm());
      v.rerender(draw());
      const next = result.current.review!;
      expect(confirmedExactTextTreatment(next, id, policy)).toBe("exact-age");
      expect(result.current.job?.outputs.safeOutputReady).toBe(true);
      expect(deriveSingleResultView(result.current.job!, next)).toMatchObject({
        state: "ready",
        safeText: "Paciente de 47 años.",
      });
      expect(derivePrivacyGateView(result.current.job!, next)).toMatchObject({
        safeOutputReady: true,
        residualRisk: { checksPassed: true },
      });

      act(() => result.current.confirmNarrativeExactClinical(first, id, "exact-age", policy));
      expect(result.current.review).toBe(next);
      fireEvent.click(inspector().getByRole("button", { name: "Deshacer decisión" }));
      v.rerender(draw());
      expect(result.current.review?.decisions[id]).toBeUndefined();
      expect(select()).toHaveValue("");
    }
  );
});
