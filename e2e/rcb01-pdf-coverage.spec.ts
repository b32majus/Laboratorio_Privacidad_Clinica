import { openPrivacyGate } from "./harness/flows";
/**
 * RC-B 01 (F-001) browser oracle: a partially covered PDF is refused.
 *
 * A PDF whose text layer does not cover the whole document (a digital page
 * plus an image-only page, or text and an image on the same page) may hold
 * clinical content the text layer cannot describe. The rendered product must
 * never present it as a usable document:
 *
 *  - INDIVIDUAL: the start surface shows the Spanish typed refusal, names the
 *    page the adapter verified, offers local remedies only (no OCR service)
 *    and creates NO job;
 *  - BATCH: the refused document stays visible as an error item with the same
 *    Spanish message, is counted as an error and never contributes to a
 *    Ready/exportable result — the Safe summary stays unavailable.
 *
 * All fixtures are the committed synthetic PDFs built by
 * `app-v4/src/input/fixtures/generate-fixtures.mjs`. No real PHI anywhere. The
 * auto no-network fixture from ./harness/fixtures applies to both tests.
 */
import fs from "node:fs";
import path from "node:path";

import { expect, test } from "./harness/fixtures";
import { selectFiles, type FileInput } from "./harness/flows";

const PDF_FIXTURES_DIR = path.resolve(__dirname, "../app-v4/src/input/fixtures");

/** One committed synthetic PDF, uploaded by name with real bytes. */
function syntheticPdf(name: string): FileInput {
  return {
    name,
    mimeType: "application/pdf",
    buffer: fs.readFileSync(path.join(PDF_FIXTURES_DIR, name)),
  };
}

const MIXED_PDF = "sample-mixed-text-image.pdf";
const DIGITAL_PDF = "sample-multipage-digital.pdf";

test("RC-B 01 F-001: a partially covered PDF is refused on the start surface and creates no job", async ({
  page,
}) => {
  await page.goto("/");
  await selectFiles(page, syntheticPdf(MIXED_PDF));
  await page.getByRole("button", { name: "Crear trabajo" }).click();

  const alert = page.getByRole("alert").first();
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(/contenido visual que no se puede verificar/i);
  // The adapter verified page 2 as the uncovered page and the copy says so.
  await expect(alert).toContainText(/en la página 2/i);
  // Local remedies only: never an invitation to send the document elsewhere.
  await expect(alert).toContainText(/capa de texto completa/i);
  await expect(alert).not.toContainText(/servicio|remoto|en línea|sube el documento/i);

  // No Job was created: the quiet shell keeps its empty start state.
  await expect(page.getByText("Aún no hay trabajo")).toBeVisible();
  await expect(page.getByRole("button", { name: "Revisión" })).toHaveCount(0);
});

test("RC-B 01 F-001: a batch with one partially covered PDF never becomes Ready nor exports it", async ({
  page,
}) => {
  await page.goto("/");
  await selectFiles(page, [syntheticPdf(DIGITAL_PDF), syntheticPdf(MIXED_PDF)]);
  await page.getByRole("button", { name: "Crear trabajo" }).click();

  // The batch queue lists both documents; orientation starts on the items
  // that need attention, so the refused document is the visible one.
  const docList = page.getByRole("list", { name: "Estado de los documentos del lote" });
  const refusedRow = docList.getByRole("listitem").filter({ hasText: MIXED_PDF });
  await expect(refusedRow).toContainText("Error");
  await expect(refusedRow).toContainText(/contenido visual que no se puede verificar/i);
  await expect(refusedRow).toContainText(/en la página 2/i);

  const counts = page.getByRole("group", { name: "Filtrar documentos del lote" });
  await expect(counts.getByRole("button", { name: "Todos (2)" })).toBeVisible();
  await expect(counts.getByRole("button", { name: "Necesitan atención (1)" })).toBeVisible();

  // The rejected file is known before the valid PDF has finished processing.
  // Wait for that second outcome so the gate cannot reset during navigation.
  await expect(counts.getByRole("button", { name: "Listos (1)" })).toBeVisible({ timeout: 30000 });

  // Privacy Gate: the refused document is a factual error, never a Ready one.
  await counts.getByRole("button", { name: "Todos (2)" }).click();
  await openPrivacyGate(page);
  const gateCounts = page.getByRole("group", { name: "Recuentos de documentos del lote" });
  await expect(gateCounts).toContainText("Con error activo: 1");
  const checkpoint = page.getByRole("region", { name: "Punto de control de la decisión" });
  await expect(checkpoint).not.toContainText("Preparado");

  // The Result of the batch is never Ready: the refused document contributes
  // no safe output, so the consolidated Safe summary stays unavailable.
  const resultButton = page.getByRole("button", { name: "Ir al resultado" });
  await expect(resultButton).toBeEnabled();
  await resultButton.click();
  await expect(page.getByRole("heading", { level: 2, name: "Resultado" })).toBeVisible();
  await expect(page.locator("[data-result-state]")).not.toHaveAttribute(
    "data-result-state",
    "ready"
  );
  await expect(
    page.getByRole("button", { name: "Descargar inventario del lote (.csv)" })
  ).toBeDisabled();
});
