import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import type { PrivacyPolicyId } from "../domain/job";
import { createReviewSession, applyDecision, type ReviewSession } from "./review-domain";
import { confirmTextAgeBand } from "./text-age.d026";
import { confirmDirectDeletions } from "./text-exceptions.d026";
import { ReviewWorkspace } from "./ReviewWorkspace";
afterEach(cleanup);
const fixture = () =>
  createReviewSession({
    originalText: "47 años; 64 años.",
    detections: [
      { type: "EDAD", subtype: "anios", start: 0, end: 7, proposed: "40–49 años" },
      { type: "EDAD", subtype: "anios", start: 9, end: 16, proposed: "60–69 años" },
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
      onConfirmAgeBand={(expected, id, width, expectedPolicy) => {
        if (policy === expectedPolicy) setS(confirmTextAgeBand(s, expected, id, width, policy));
      }}
      onResetDecision={(expected, id) => {
        if (s === expected) setS(applyDecision(s, id, "pending"));
      }}
    />
  );
}
const inspector = () =>
  within(screen.getByRole("complementary", { name: "Inspector del hallazgo" }));
describe("D026 narrative age selection", () => {
  it("shows only explicit choices, commits on Apply, advances once, and permits undo", () => {
    const s = fixture(),
      refState = { current: s };
    render(<Harness initial={s} policy="standard" refState={refState} />);
    const select = () => inspector().getByRole("combobox", { name: "Intervalo de edad" });
    expect(select()).toHaveValue("");
    expect(inspector().getByRole("button", { name: "Aplicar intervalo" })).toBeDisabled();
    fireEvent.change(select(), { target: { value: "5" } });
    expect(inspector().getByText("Resultado propuesto: 45–49 años")).toBeInTheDocument();
    expect(refState.current).toBe(s);
    fireEvent.click(inspector().getByRole("button", { name: "Aplicar intervalo" }));
    expect(refState.current.decisions[s.detections[0].id]).toMatchObject({
      status: "modified",
      replacement: "45–49 años",
    });
    expect(refState.current.decisions[s.detections[1].id]).toBeUndefined();
    expect(inspector().getByText("64 años", { selector: "code" })).toBeInTheDocument();
    expect(select()).toHaveValue("");
    fireEvent.click(
      screen
        .getByRole("region", { name: "Tratamientos por categoría" })
        .querySelectorAll("li button")[0]
    );
    fireEvent.click(inspector().getByRole("button", { name: "Deshacer decisión" }));
    expect(refState.current.decisions[s.detections[0].id]).toBeUndefined();
    expect(select()).toHaveValue("");
  });
  it("invalidates a draft when policy changes, and excludes width 5 under strict", () => {
    const s = fixture(),
      refState = { current: s };
    const { rerender } = render(<Harness initial={s} policy="standard" refState={refState} />);
    fireEvent.change(inspector().getByRole("combobox", { name: "Intervalo de edad" }), {
      target: { value: "5" },
    });
    rerender(<Harness initial={s} policy="strict" refState={refState} />);
    expect(inspector().queryByRole("option", { name: /^5 años$/ })).not.toBeInTheDocument();
    expect(inspector().getByRole("combobox", { name: "Intervalo de edad" })).toHaveValue("");
    expect(inspector().getByRole("button", { name: "Aplicar intervalo" })).toBeDisabled();
    expect(refState.current).toBe(s);
  });
});
