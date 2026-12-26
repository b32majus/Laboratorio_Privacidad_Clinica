import { openPrivacyGate } from "./harness/flows";
/**
 * Document-batch contracts E2E (Work Order T21 #25; SPEC_V4_QUALITY_SECURITY_
 * DEPLOY.md §1 E2E list, D-011).
 *
 * Synthetic committed fixtures: two valid TXT documents and one corrupt PDF.
 * Covered contracts:
 *  - a failed batch item stays VISIBLE (batch queue document list, privacy
 *    gate — quiet shell #84: the former input failures section is unmounted on
 *    the direct Review landing) and is never hidden;
 *  - review completion is real per-document state: navigating between
 *    documents never marks anything reviewed, and one document's completed
 *    review never completes the batch;
 *  - even a fully reviewed batch has no fabricated batch-wide output: both
 *    download actions stay disabled with the typed spec reason.
 */
import { expect, test } from "./harness/fixtures";
import { selectFiles } from "./harness/flows";
import type { Locator, Page } from "@playwright/test";

import fs from "node:fs";
import path from "node:path";

const FIXTURES_DIR = path.resolve(__dirname, "fixtures");
const DOC_1 = path.join(FIXTURES_DIR, "batch-doc-1.txt");
const DOC_2 = path.join(FIXTURES_DIR, "batch-doc-2.txt");
const CORRUPT_PDF = path.resolve(__dirname, "../app-v4/src/input/fixtures/corrupt.pdf");
const SCANNED_PDF = path.resolve(__dirname, "../app-v4/src/input/fixtures/sample-scanned.pdf");

/**
 * #86: the batch queue opens on the Necesitan atención filter whenever it has
 * items. These #78 journey specs exercise the full per-document list, so they
 * select the `Todos` view explicitly (orientation filtering itself is proven
 * by the dedicated #86 journey below).
 */
async function showAllDocuments(page: Page): Promise<void> {
  await page
    .getByRole("group", { name: "Filtrar documentos del lote" })
    .getByRole("button", { name: /^Todos \(/ })
    .click();
}

/** Direct-child pane zone order of a live Review grid, read from the DOM. */
function gridZoneOrder(scope: Locator): Promise<string[]> {
  return scope.evaluate((grid) =>
    Array.from(grid.children).map((child): string => {
      if (child.classList.contains("sx-review-document")) return "document";
      if (child.classList.contains("sx-review-findings")) return "findings";
      if (child.classList.contains("sx-review-inspector")) return "inspector";
      return "unknown";
    })
  );
}

/**
 * First sequential-Tab entrance into each of the three live Review zones, from
 * a deterministic blurred origin. Detects the closest zone ancestor of the real
 * `document.activeElement`; never programmatically focuses a pane.
 */
async function tabZoneEntranceOrder(page: Page): Promise<string[]> {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
  const seen: string[] = [];
  for (let i = 0; i < 250 && seen.length < 3; i += 1) {
    await page.keyboard.press("Tab");
    const zone = await page.evaluate((): string | null => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) return null;
      const zone = active.closest(".sx-review-document, .sx-review-findings, .sx-review-inspector");
      if (!zone) return null;
      if (zone.classList.contains("sx-review-document")) return "document";
      if (zone.classList.contains("sx-review-findings")) return "findings";
      return "inspector";
    });
    if (zone && !seen.includes(zone)) seen.push(zone);
  }
  return seen;
}

test("a failed batch item stays visible and never blocks the rest of the batch silently", async ({
  page,
}) => {
  await page.goto("/");
  await selectFiles(page, [DOC_1, CORRUPT_PDF, DOC_2]);
  await page.getByRole("button", { name: "Crear trabajo" }).click();

  // Quiet shell (#84): the batch queue lands directly on Review and the
  // failed read is surfaced there immediately, by name (never hidden).
  await showAllDocuments(page);

  const docList = page.getByRole("list", { name: "Estado de los documentos del lote" });
  // The failed item stays listed in review, with its status and error.
  await expect(docList).toContainText("corrupt.pdf");
  await expect(docList).toContainText("Error");

  // Document 1 review: a real decision on its own session.
  const progress = page.getByRole("status", { name: "Progreso de la revisión" });
  await expect(progress).toContainText("Pendientes: 1");
  await page
    .getByRole("list", { name: "Hallazgos", exact: true })
    .getByRole("button", { name: /12345678A/ })
    .click();
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(docList.filter({ hasText: "batch-doc-1.txt" })).toContainText("Completado");

  // Privacy Gate: the failed item and the real per-item counts are factual.
  await openPrivacyGate(page);
  const batchCounts = page.getByRole("group", { name: "Recuentos de documentos del lote" });
  await expect(batchCounts).toContainText("Con error activo: 1");
  await expect(batchCounts).toContainText("Pendientes: 1");
  await expect(page.getByRole("alert").last()).toContainText(
    "un documento del lote no se pudo procesar"
  );
  await expect(page.getByRole("alert").last()).toContainText("corrupt.pdf");

  // Export is the batch Result: reachable while the artifact is
  // unauthorized, communicating blocked without enabling production.
  const exportButton = page.getByRole("button", { name: "Ir al resultado" });
  await expect(exportButton).toBeEnabled();
  await exportButton.click();
  await expect(page.getByRole("heading", { level: 2, name: "Resultado" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bloqueado" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Descargar inventario del lote (.csv)" })
  ).toBeDisabled();
  // The corrective action returns to the still-pending review without loss.
  await page.getByRole("button", { name: "Volver a la revisión" }).click();
  await showAllDocuments(page);
  await expect(docList.filter({ hasText: "batch-doc-1.txt" })).toContainText("Completado");
});

test("navigation never fabricates review completion and a reviewed batch has no fabricated output", async ({
  page,
}) => {
  await page.goto("/");
  await selectFiles(page, [DOC_1, DOC_2]);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await showAllDocuments(page);

  const docList = page.getByRole("list", { name: "Estado de los documentos del lote" });
  const progress = page.getByRole("status", { name: "Progreso de la revisión" });

  // Viewing documents changes nothing: both stay Requiere revisión.
  await expect(progress).toContainText("Pendientes: 1");
  await docList.getByRole("button", { name: /batch-doc-2\.txt/ }).click();
  await docList.getByRole("button", { name: /batch-doc-1\.txt/ }).click();
  await expect(docList.filter({ hasText: "batch-doc-2.txt" })).toContainText("Requiere revisión");
  await expect(docList.filter({ hasText: "batch-doc-1.txt" })).toContainText("Requiere revisión");

  // First document completed — the batch is still not complete.
  await page
    .getByRole("list", { name: "Hallazgos", exact: true })
    .getByRole("button", { name: /12345678A/ })
    .click();
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(docList.filter({ hasText: "batch-doc-1.txt" })).toContainText("Completado");
  await expect(docList.filter({ hasText: "batch-doc-2.txt" })).toContainText("Requiere revisión");

  // Complete the second document: the batch review is now truly complete.
  await docList.getByRole("button", { name: /batch-doc-2\.txt/ }).click();
  await page
    .getByRole("list", { name: "Hallazgos", exact: true })
    .getByRole("button", { name: /87654321B/ })
    .click();
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(docList.filter({ hasText: "batch-doc-2.txt" })).toContainText("Completado");

  // A completed batch review reaches the ready batch Result: exactly one
  // primary Safe action producing the deterministic Safe manifest.
  await openPrivacyGate(page);
  await expect(page.getByRole("group", { name: "Recuentos de documentos del lote" })).toContainText(
    "Completados: 2"
  );
  await page.getByRole("button", { name: "Ir al resultado" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Resultado" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Listo para usar" })).toBeVisible();
  const [csvDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar inventario del lote (.csv)" }).click(),
  ]);
  expect(csvDownload.suggestedFilename()).toBe("resumen-lote-seguro.csv");
  const csv = fs.readFileSync(await csvDownload.path(), "utf8");
  expect(csv).toBe("indice_lote,estado,disposicion\n1,completado,\n2,completado,");
  // The Safe manifest carries no source filenames and no source content.
  expect(csv).not.toContain("batch-doc-");
  expect(csv).not.toContain("12345678A");
  expect(csv).not.toContain("87654321B");
});

test("batch failure recovery (#78): acknowledge and remove act only on the failed item and never fabricate readiness", async ({
  page,
}) => {
  await page.goto("/");
  await selectFiles(page, [DOC_1, CORRUPT_PDF, DOC_2]);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await showAllDocuments(page);

  const docList = page.getByRole("list", { name: "Estado de los documentos del lote" });
  const failedRow = docList.getByRole("listitem").filter({ hasText: "corrupt.pdf" });

  // A read failure keeps no retained text, so NO retry is offered (fail-closed).
  await expect(failedRow).toContainText("Error");
  await expect(failedRow.getByRole("button", { name: "Reintentar" })).toHaveCount(0);

  // Realistic failure-recovery journey (handoff §10, correction F4c): the
  // UNRELATED documents carry completed review decisions BEFORE any recovery
  // action, so the assertions below can falsify loss of pre-existing work.
  await page
    .getByRole("list", { name: "Hallazgos", exact: true })
    .getByRole("button", { name: /12345678A/ })
    .click();
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(docList.filter({ hasText: "batch-doc-1.txt" })).toContainText("Completado");
  await docList.getByRole("button", { name: /batch-doc-2\.txt/ }).click();
  await page
    .getByRole("list", { name: "Hallazgos", exact: true })
    .getByRole("button", { name: /87654321B/ })
    .click();
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(docList.filter({ hasText: "batch-doc-2.txt" })).toContainText("Completado");

  // Acknowledge is immediate and never claims resolution: the control
  // reflects the JOB fact (only a real mutation removes it), the error stays
  // visible and the fact is never presented as resolution.
  await failedRow.getByRole("button", { name: "Reconocer error" }).click();
  await expect(failedRow.getByRole("button", { name: "Reconocer error" })).toHaveCount(0);
  await expect(failedRow).toContainText("Error reconocido");
  await expect(failedRow).toContainText("Error");
  await expect(failedRow.getByRole("button", { name: "Reintentar" })).toHaveCount(0);

  // Removal: the first action only REVEALS the consequence; Cancel is zero
  // mutation and the failure stays active.
  await failedRow.getByRole("button", { name: "Retirar del lote" }).click();
  const confirmGroup = failedRow.getByRole("group", {
    name: /Confirmar la retirada de corrupt\.pdf/,
  });
  await expect(confirmGroup).toContainText("los demás documentos no se verán afectados");
  await confirmGroup.getByRole("button", { name: "Cancelar" }).click();
  await expect(confirmGroup).toHaveCount(0);
  await expect(failedRow).toContainText("Error");
  await expect(failedRow).not.toContainText("Retirado del lote");

  // Confirmed removal applies exactly once: the disposition is visible, the
  // recovery actions are gone, and the failure message is retained verbatim.
  await failedRow.getByRole("button", { name: "Retirar del lote" }).click();
  await failedRow.getByRole("button", { name: "Confirmar retirada" }).click();
  await expect(failedRow).toContainText("Retirado del lote");
  // The acknowledged fact (recorded before the removal) stays part of the
  // retained history; the recovery actions are gone.
  await expect(failedRow).toContainText("Error reconocido");
  await expect(failedRow.getByRole("button", { name: "Reconocer error" })).toHaveCount(0);
  await expect(failedRow.getByRole("button", { name: "Retirar del lote" })).toHaveCount(0);

  // The pre-existing review decisions SURVIVED every recovery action
  // (correction F4c): both unrelated documents are still completed.
  await expect(docList.filter({ hasText: "batch-doc-1.txt" })).toContainText("Completado");
  await expect(docList.filter({ hasText: "batch-doc-2.txt" })).toContainText("Completado");

  // Privacy Gate: the removed item is factual history ("Retirados: 1" keeps it,
  // "Retirado del lote" names the disposition) but it is NO longer an active
  // blocker, so the fail-closed batch-failure alert is gone; the acknowledged
  // fact stays visible.
  await openPrivacyGate(page);
  await expect(page.getByRole("group", { name: "Recuentos de documentos del lote" })).toContainText(
    "Completados: 2"
  );
  await expect(page.getByRole("group", { name: "Recuentos de documentos del lote" })).toContainText(
    "Con error activo: 0"
  );
  await expect(page.getByRole("group", { name: "Recuentos de documentos del lote" })).toContainText(
    "Retirados: 1"
  );
  const batchItems = page.getByRole("list", { name: "Estado de los documentos del lote" });
  await expect(batchItems).toContainText("Retirado del lote");
  await expect(batchItems).toContainText("Error reconocido");
  await expect(
    page.getByRole("alert").filter({ hasText: "un documento del lote no se pudo procesar" })
  ).toHaveCount(0);

  // Export is the ready batch Result: the removed failure is manifest
  // history (error/retirado at its original index), never a blocker and
  // never completion. The pre-existing review decisions survived.
  await page.getByRole("button", { name: "Ir al resultado" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Resultado" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Listo para usar" })).toBeVisible();
  const [csvDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar inventario del lote (.csv)" }).click(),
  ]);
  expect(csvDownload.suggestedFilename()).toBe("resumen-lote-seguro.csv");
  const csv = fs.readFileSync(await csvDownload.path(), "utf8");
  expect(csv).toBe(
    "indice_lote,estado,disposicion\n1,completado,\n2,error,retirado\n3,completado,"
  );
  expect(csv).not.toContain("corrupt.pdf");
});

test("batch failure recovery (#78): an all-failed batch with every item removed never asserts review completion (correction F1)", async ({
  page,
}) => {
  await page.goto("/");
  // Both documents fail their read: an ALL-FAILED batch.
  await selectFiles(page, [CORRUPT_PDF, SCANNED_PDF]);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await showAllDocuments(page);

  const docList = page.getByRole("list", { name: "Estado de los documentos del lote" });
  await expect(docList).toContainText("corrupt.pdf");
  await expect(docList).toContainText("sample-scanned.pdf");
  // File names are queued metadata; wait for both actual read failures to settle.
  const corruptRow = docList.getByRole("listitem").filter({ hasText: "corrupt.pdf" });
  const scannedRow = docList.getByRole("listitem").filter({ hasText: "sample-scanned.pdf" });
  await expect(corruptRow).toContainText("Error");
  await expect(scannedRow).toContainText("Error");

  // No session exists, so the Spanish empty state shows; it stays factual,
  // advertises only per-row recovery and never instructs job recreation
  // (correction F5).
  await expect(page.getByText(/No hay ningún documento disponible para revisión/)).toBeVisible();
  await expect(page.getByText(/acciones de recuperación que cada uno ofrece/)).toBeVisible();
  await expect(page.getByText(/Create a new job/)).toHaveCount(0);
  await expect(page.getByText(/crear un nuevo trabajo/i)).toHaveCount(0);

  // Remove EVERY failed item through the confirmed flow.
  for (const name of ["corrupt.pdf", "sample-scanned.pdf"]) {
    const row = docList.getByRole("listitem").filter({ hasText: name });
    await row.getByRole("button", { name: "Retirar del lote" }).click();
    await row.getByRole("button", { name: "Confirmar retirada" }).click();
    await expect(row).toContainText("Retirado del lote");
    await expect(row).toContainText("Error");
    await expect(row.getByRole("button", { name: "Reconocer error" })).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Retirar del lote" })).toHaveCount(0);
  }

  // Privacy Gate boundary: with nothing pending, no active failure and no job
  // error, the checkpoint still NEVER asserts review completion (no
  // evaluable document remains) and never re-blocks on the resolved failures.
  await openPrivacyGate(page);
  const checkpoint = page.getByRole("region", { name: "Punto de control de la decisión" });
  await expect(checkpoint).toContainText("Necesita atención");
  await expect(checkpoint).not.toContainText("Preparado");
  await expect(checkpoint).toContainText(
    "No queda ningún documento del lote disponible para revisión"
  );
  await expect(checkpoint).toContainText("retiraron deliberadamente");
  await expect(checkpoint).not.toContainText(
    "Todas las decisiones de revisión obligatorias están registradas"
  );
  await expect(
    page.getByRole("alert").filter({ hasText: "un documento del lote no se pudo procesar" })
  ).toHaveCount(0);
  const counts = page.getByRole("group", { name: "Recuentos de documentos del lote" });
  await expect(counts).toContainText("Con error activo: 0");
  await expect(counts).toContainText("Retirados: 2");
  await expect(counts).toContainText("Pendientes: 0");
  await expect(counts).toContainText("Completados: 0");
  await expect(page.getByRole("list", { name: "Estado de los documentos del lote" })).toContainText(
    "Retirado del lote"
  );

  // The batch Result stays reachable: with every failure removed but no
  // evaluable document, it communicates needs-attention and the Safe
  // summary stays unavailable (no fabricated readiness, no re-blocking).
  const exportButton = page.getByRole("button", { name: "Ir al resultado" });
  await expect(exportButton).toBeEnabled();
  await exportButton.click();
  await expect(page.getByRole("heading", { level: 2, name: "Resultado" })).toBeVisible();
  await expect(page.locator("[data-result-state]")).toHaveAttribute(
    "data-result-state",
    "needs-attention"
  );
  await expect(
    page.getByRole("button", { name: "Descargar inventario del lote (.csv)" })
  ).toBeDisabled();
});

/**
 * Issue #86 (REC-06): work-queue orientation at realistic batch size.
 *
 * Twelve synthetic/no-PHI documents (ten review-required TXT + one corrupt
 * PDF + one scanned PDF, both local read failures) exercise the orientation
 * claim: pending/ready/removed documents are located through the live counts
 * and filters instead of scanning the full list. The defaults and the
 * category-change feedback behavior are asserted on the real application.
 */
test("batch work-queue orientation (#86): realistic 12-document batch is orientable without scanning the list", async ({
  page,
}) => {
  await page.goto("/");
  const synthetic = Array.from({ length: 10 }, (_entry, index) => {
    const number = String(index + 1).padStart(2, "0");
    return {
      name: `synth-doc-${number}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from(
        `Documento sintético batch ${number}.\nIdentificador de prueba: DNI 12345678A.\nContenido clínico simulado para E2E.\n`
      ),
    };
  });
  const failures = [CORRUPT_PDF, SCANNED_PDF].map((source) => ({
    name: path.basename(source),
    mimeType: "application/pdf",
    buffer: fs.readFileSync(source),
  }));
  await selectFiles(page, [...synthetic, ...failures]);
  await page.getByRole("button", { name: "Crear trabajo" }).click();

  const docList = page.getByRole("list", { name: "Estado de los documentos del lote" });
  const filters = page.getByRole("group", { name: "Filtrar documentos del lote" });
  const filterButton = (label: RegExp) => filters.getByRole("button", { name: label });

  // The queue settles into 10 review-required + 2 failed items and opens on
  // Necesitan atención (the default whenever it has items).
  await expect(filterButton(/^Necesitan atención \(12\)/)).toBeVisible();
  await expect(filterButton(/^En curso \(0\)/)).toBeVisible();
  await expect(filterButton(/^Todos \(12\)/)).toBeVisible();
  await expect(filterButton(/^Necesitan atención \(12\)/)).toHaveAttribute("aria-pressed", "true");
  await expect(docList.getByRole("listitem")).toHaveCount(12);

  // Complete one document: it leaves attention and becomes locatable in Listos
  // without scanning the queue, while the open document keeps its workspace.
  await docList.getByRole("button", { name: /synth-doc-01\.txt/ }).click();
  await page
    .getByRole("list", { name: "Hallazgos", exact: true })
    .getByRole("button", { name: /12345678A/ })
    .click();
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(filterButton(/^Listos \(1\)/)).toBeVisible();
  await expect(filterButton(/^Necesitan atención \(11\)/)).toBeVisible();
  await expect(page.getByText(/no pertenece al filtro actual/i)).toBeVisible();

  // An empty filter explains itself and offers the Mostrar todos recovery.
  await filterButton(/^Retirados \(0\)/).click();
  await expect(
    page.getByText(/No hay ningún documento que coincida con este filtro\./)
  ).toBeVisible();
  await page.getByRole("button", { name: "Mostrar todos" }).click();
  await expect(filterButton(/^Todos \(12\)/)).toHaveAttribute("aria-pressed", "true");

  // Remove both local failures from Necesitan atención. Their consequence must
  // stay perceptible although the rows leave the filter.
  await filterButton(/^Necesitan atención \(11\)/).click();
  for (const name of ["corrupt.pdf", "sample-scanned.pdf"]) {
    const row = docList.getByRole("listitem").filter({ hasText: name });
    await row.getByRole("button", { name: "Retirar del lote" }).click();
    await row.getByRole("button", { name: "Confirmar retirada" }).click();
  }
  await expect(page.getByText(/se ha retirado del lote/i)).toBeVisible();
  await expect(filterButton(/^Retirados \(2\)/)).toBeVisible();
  await expect(filterButton(/^Necesitan atención \(9\)/)).toBeVisible();

  // Retirados locates both removed errors; they stay distinguishable from
  // completed and offer no further recovery actions.
  await filterButton(/^Retirados \(2\)/).click();
  const removedRows = docList.getByRole("listitem");
  await expect(removedRows).toHaveCount(2);
  await expect(docList).toContainText("corrupt.pdf");
  await expect(docList).toContainText("sample-scanned.pdf");
  await expect(docList).toContainText("Retirado del lote");
  await expect(docList).toContainText("Error");
  await expect(docList.getByRole("button", { name: "Retirar del lote" })).toHaveCount(0);
  await expect(docList.getByRole("button", { name: "Reconocer error" })).toHaveCount(0);

  // Listos locates the completed document without the attention rows.
  await filterButton(/^Listos \(1\)/).click();
  await expect(docList.getByRole("listitem")).toHaveCount(1);
  await expect(docList).toContainText("synth-doc-01.txt");
  await expect(docList).toContainText("Completado");
  await expect(docList).not.toContainText("Requiere revisión");

  // Necesitan atención is exactly the remaining 9 unresolved documents.
  await filterButton(/^Necesitan atención \(9\)/).click();
  await expect(docList.getByRole("listitem")).toHaveCount(9);
  await expect(docList).not.toContainText("Completado");
  await expect(docList).not.toContainText("Retirado del lote");
});

/**
 * CORA-91-F1 S1 (cross-browser): the real current-session batch Review keeps
 * its DOM/source order, spatial order and sequential Tab order coherent at the
 * accepted batch breakpoints (desktop > 720: document → inspector → findings;
 * ≤ 720: inspector → document → findings). Reuses the synthetic batch flow.
 */
test("CORA-91-F1 Batch Tab order matches visual panes", async ({ page }) => {
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await selectFiles(page, [DOC_1, DOC_2]);
    await page.getByRole("button", { name: "Crear trabajo" }).click();
    await showAllDocuments(page);

    const grid = page.getByRole("region", { name: "Espacio de revisión" });
    const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
    await expect(grid).toHaveCount(1);
    await expect(page.locator(".sx-review-document")).toHaveCount(1);
    await expect(page.locator(".sx-review-findings")).toHaveCount(1);
    await expect(page.locator(".sx-review-inspector")).toHaveCount(1);

    const expected =
      width > 720 ? ["document", "inspector", "findings"] : ["inspector", "document", "findings"];
    const dom = await gridZoneOrder(grid);
    const tab = await tabZoneEntranceOrder(page);
    console.log(`CORA-91-F1 batch ${width} DOM=${dom.join(",")} TAB=${tab.join(",")}`);
    expect(dom).toEqual(expected);
    expect(tab).toEqual(expected);

    // Current session selection and real decision are preserved.
    await expect(inspector.locator('dt:text-is("Original") + dd')).toHaveText("12345678A");
    await expect(inspector.locator('dt:text-is("Decisión actual") + dd')).toHaveText("Pendiente");
    await expect(page.getByRole("status", { name: "Progreso de la revisión" })).toContainText(
      "Pendientes: 1"
    );
  }
});
