import { bindSingleOutputAvailability } from "../privacy-gate/output-authorization.d026";
import { beginProcessing, completeProcessing } from "../domain/job";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { createJob, withReviewState, type Job } from "../domain/job";
import { applyDecision, createReviewSession, getFinalText } from "../review/review-domain";
import { ExportStep } from "./ExportStep";

afterEach(cleanup);

const SOURCE = "Paciente: Carmen Sánchez. Fecha: 05/01/2024.";
const name = SOURCE.indexOf("Carmen Sánchez");
const date = SOURCE.indexOf("05/01/2024");
const pending = createReviewSession({
  sessionId: "d025-result-source",
  originalText: SOURCE,
  detections: [
    { type: "NOMBRE", start: name, end: name + "Carmen Sánchez".length, proposed: "PACIENTE-1" },
    { type: "FECHA", start: date, end: date + "05/01/2024".length, proposed: "01/2024" },
  ],
});
const ready = applyDecision(
  applyDecision(pending, pending.detections[0].id, "accepted"),
  pending.detections[1].id,
  "accepted"
);
function job(complete: boolean): Job {
  const base = withReviewState(
    completeProcessing(beginProcessing(createJob({ type: "pasted-text", text: SOURCE }))),
    { complete }
  );
  return Object.freeze({
    ...base,
    outputs: bindSingleOutputAvailability(base, complete ? ready : pending),
  });
}

describe("D025 D1 · Resultado V3+V4 real", () => {
  it("presenta un estado factual seguido por dos zonas Safe y Confidential realmente separadas", () => {
    render(<ExportStep job={job(true)} review={ready} />);
    const result = screen.getByRole("region", { name: "Tu información preparada" });
    expect(result).toHaveClass("sx-v3-result-layout");
    expect(
      within(result).getByRole("heading", { level: 2, name: "Tu información preparada" })
    ).toBeVisible();
    expect(within(result).getByRole("heading", { name: "Listo para usar" })).toBeVisible();

    const safe = within(result).getByRole("region", { name: "Salida preparada · Safe" });
    const confidential = within(result).getByRole("region", { name: "Auditoría confidencial" });
    expect(safe).toHaveClass("sx-v3-safe-panel");
    expect(confidential).toHaveClass("sx-v3-confidential-panel");
    expect(within(safe).getByRole("heading", { name: "Texto para utilizar" })).toBeVisible();
    expect(within(confidential).getByText("Auditoría y correspondencias")).toBeVisible();

    const preview = within(safe).getByRole("region", { name: "Vista previa de salida Safe" });
    expect(preview).toHaveTextContent(getFinalText(ready));
    expect(preview).not.toHaveTextContent("Carmen Sánchez");
    expect(within(safe).getByRole("button", { name: "Copiar texto preparado" })).toBeEnabled();
    expect(
      within(confidential).getByRole("button", { name: "Descargar auditoría confidencial (.txt)" })
    ).toBeEnabled();
    expect(
      within(safe).queryByText(/confirmación de descarga confidencial/i)
    ).not.toBeInTheDocument();
    expect(within(result).getByRole("button", { name: "Volver a la revisión" })).toBeEnabled();
  });

  it("mantiene Safe bloqueada con pendientes sin mostrar bytes de salida pero conserva la zona Confidential independiente", () => {
    render(<ExportStep job={job(false)} review={pending} />);
    const safe = screen.getByRole("region", { name: "Salida preparada · Safe" });
    const confidential = screen.getByRole("region", { name: "Auditoría confidencial" });
    expect(screen.getByRole("heading", { name: "Requiere tu atención" })).toBeVisible();
    expect(within(safe).queryByRole("region", { name: "Vista previa de salida Safe" })).toBeNull();
    expect(within(safe).getByRole("button", { name: "Copiar texto preparado" })).toBeDisabled();
    expect(
      within(confidential).getByRole("button", { name: "Descargar auditoría confidencial (.txt)" })
    ).toBeEnabled();
    expect(within(safe).queryByText("PACIENTE-1")).toBeNull();
  });

  it("Confidential nunca comparte su contenido ni confirmación con Safe", () => {
    render(<ExportStep job={job(true)} review={ready} />);
    const safe = screen.getByRole("region", { name: "Salida preparada · Safe" });
    const confidential = screen.getByRole("region", { name: "Auditoría confidencial" });
    fireEvent.click(
      within(confidential).getByRole("button", { name: "Descargar auditoría confidencial (.txt)" })
    );
    expect(
      within(confidential).getByRole("group", { name: "Confirmación de descarga confidencial" })
    ).toBeVisible();
    expect(
      within(safe).queryByRole("group", { name: "Confirmación de descarga confidencial" })
    ).toBeNull();
    fireEvent.click(
      within(confidential).getByRole("button", { name: "Cancelar descarga confidencial" })
    );
    expect(
      within(confidential).queryByRole("group", { name: "Confirmación de descarga confidencial" })
    ).toBeNull();
    expect(
      within(safe).getByRole("region", { name: "Vista previa de salida Safe" })
    ).toHaveTextContent(getFinalText(ready));
  });
});
