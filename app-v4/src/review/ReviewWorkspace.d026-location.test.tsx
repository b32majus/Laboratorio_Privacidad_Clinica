import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import type { PrivacyPolicyId } from "../domain/job";
import { createReviewSession, applyDecision, type ReviewSession } from "./review-domain";
import { confirmTextLocationTreatment } from "./text-location.d026";
import { confirmDirectDeletions } from "./text-exceptions.d026";
import { ReviewWorkspace } from "./ReviewWorkspace";
afterEach(cleanup);
const fixture = () =>
  createReviewSession({
    originalText: "Hospital Ficticio. Ciudad Ficticia.",
    detections: [
      { type: "UBICACION", subtype: "hospital", start: 0, end: 17, proposed: "Centro A" },
      { type: "UBICACION", subtype: "ciudad", start: 19, end: 34, proposed: "Ciudad A" },
    ],
  });
function Harness({
  initial,
  policy,
  refState,
}: {
  initial: ReviewSession;
  policy: PrivacyPolicyId;
  refState: { current: ReviewSession };
}) {
  const [s, setS] = useState(initial);
  refState.current = s;
  return (
    <ReviewWorkspace
      clinicalExceptions
      policyId={policy}
      session={s}
      onDecide={(id, status, extras) => setS(applyDecision(s, id, status, extras))}
      onAddManual={() => {}}
      onConfirmDirectDeletions={(expected, ids) => setS(confirmDirectDeletions(s, expected, ids))}
      onConfirmLocationTreatment={(expected, id, action, expectedPolicy) => {
        if (policy === expectedPolicy)
          setS(confirmTextLocationTreatment(s, expected, id, action, policy));
      }}
      onResetDecision={(expected, id) => {
        if (s === expected) setS(applyDecision(s, id, "pending"));
      }}
    />
  );
}
const inspector = () =>
  within(screen.getByRole("complementary", { name: "Inspector del hallazgo" }));
const select = () => inspector().getByRole("combobox", { name: "Tratamiento de ubicación" });
const apply = () => inspector().getByRole("button", { name: "Aplicar tratamiento" });
describe("D026 narrative location selection", () => {
  it("previews generalization, applies once, advances and supports deletion and undo", () => {
    const s = fixture(),
      refState = { current: s };
    render(<Harness initial={s} policy="standard" refState={refState} />);
    expect(select()).toHaveValue("");
    expect(apply()).toBeDisabled();
    fireEvent.change(select(), { target: { value: "generalize" } });
    expect(inspector().getByText("Resultado propuesto: Centro Sanitario")).toBeInTheDocument();
    expect(refState.current).toBe(s);
    fireEvent.click(apply());
    expect(refState.current.decisions[s.detections[0].id]).toMatchObject({
      status: "modified",
      replacement: "Centro Sanitario",
    });
    expect(refState.current.decisions[s.detections[1].id]).toBeUndefined();
    expect(inspector().getByText("Ciudad Ficticia", { selector: "code" })).toBeInTheDocument();
    expect(select()).toHaveValue("");
    fireEvent.change(select(), { target: { value: "remove" } });
    expect(inspector().getByText("Resultado propuesto: Eliminar fragmento")).toBeInTheDocument();
    fireEvent.click(apply());
    expect(refState.current.decisions[s.detections[1].id]).toMatchObject({
      status: "modified",
      replacement: "",
    });
    expect(screen.getByRole("status", { name: "Revisión completada" })).toBeInTheDocument();
    fireEvent.click(
      screen
        .getByRole("region", { name: "Tratamientos por categoría" })
        .querySelectorAll("li button")[0]
    );
    fireEvent.click(inspector().getByRole("button", { name: "Deshacer decisión" }));
    expect(refState.current.decisions[s.detections[0].id]).toBeUndefined();
    expect(select()).toHaveValue("");
  });
  it("discards stale alias choice after changing policy", () => {
    const s = fixture(),
      refState = { current: s };
    const { rerender } = render(<Harness initial={s} policy="standard" refState={refState} />);
    fireEvent.change(select(), { target: { value: "pseudonymize" } });
    expect(inspector().getByText("Resultado propuesto: Centro A")).toBeInTheDocument();
    rerender(<Harness initial={s} policy="strict" refState={refState} />);
    expect(inspector().queryByRole("option", { name: "Seudonimizar" })).not.toBeInTheDocument();
    expect(select()).toHaveValue("");
    expect(apply()).toBeDisabled();
    expect(refState.current).toBe(s);
  });
});
