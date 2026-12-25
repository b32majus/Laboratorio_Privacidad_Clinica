import { afterEach, describe, it, expect } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ReviewWorkspace } from "./ReviewWorkspace";
import { createReviewSession } from "./review-domain";
import { adjudicateTextFalsePositive } from "./text-false-positive.d026";
import { assessTextResidualRisk } from "../privacy-gate/residual-risk.d026";
afterEach(cleanup);
describe("E4a contextual adjudication UI", () => {
  it("requires a contextual note, confirms the selected span only, and shows no option for an actual name context", () => {
    const originalText = "Diagnóstico: Espondilitis.";
    let session = createReviewSession({
      originalText,
      detections: [
        {
          type: "NOMBRE",
          start: 13,
          end: 24,
          lowConfidence: true,
          requiresReview: true,
          proposed: "PAC_001",
        },
      ],
    });
    const draw = () => (
      <ReviewWorkspace
        session={session}
        clinicalExceptions
        policyId="standard"
        onDecide={() => {
          throw Error("generic path not allowed");
        }}
        onAddManual={() => {}}
        onConfirmFalsePositive={(expected, id, policy, reason) => {
          session = adjudicateTextFalsePositive(session, expected, id, policy, reason);
        }}
      />
    );
    const v = render(draw()),
      panel = within(screen.getByRole("complementary", { name: "Inspector del hallazgo" }));
    const button = () => panel.getByRole("button", { name: "Confirmar falso positivo contextual" });
    expect(button()).toBeDisabled();
    fireEvent.change(panel.getByLabelText("Nota (opcional)"), {
      target: { value: "Es un término clínico, no un nombre de persona." },
    });
    expect(button()).toBeEnabled();
    fireEvent.click(button());
    v.rerender(draw());
    expect(assessTextResidualRisk(session, "standard").checksPassed).toBe(true);
    expect(panel.queryByRole("button", { name: "Confirmar falso positivo contextual" })).toBeNull();
    session = createReviewSession({
      originalText: "Paciente: Persona Ficticia.",
      detections: [
        {
          type: "NOMBRE",
          start: 10,
          end: 26,
          lowConfidence: true,
          requiresReview: true,
          proposed: "PAC_001",
        },
      ],
    });
    v.rerender(draw());
    expect(panel.queryByRole("button", { name: "Confirmar falso positivo contextual" })).toBeNull();
  });
});
