/**
 * Shared E2E flow drivers (UX-CLOSEOUT-01).
 *
 * Hoisted from per-spec copies so browser oracles reuse ONE driver set instead
 * of maintaining parallel copies. `gate-export-ux.spec.ts` and
 * `policy-guidance.spec.ts` now import these; new closeout evidence imports the
 * same helpers. Only the visible UI contract is encoded here (labels, step
 * names, contours); no assertion is weakened by moving it.
 */
import { expect, type Locator, type Page } from "@playwright/test";
import path from "node:path";

/** A file the input picker accepts: a committed path or an in-memory payload. */
export type FileInput = string | { name: string; mimeType: string; buffer: Buffer };

/** Synthetic text with no identifiers (persistent shell / policy states). */
export const PLAIN_TEXT_FIXTURE =
  "Informe de consulta externa. Diagnostico: hipertension arterial controlada.";

/** Synthetic text with the four known identifiers used by the review flow. */
export const REVIEW_FIXTURE_TEXT =
  "Informe de consulta externa. Documento del paciente: DNI 12345678A. " +
  "Telefono de contacto 600-123-456. Correo paciente1@example.com. " +
  "Historia numero NHC 00442315. Diagnostico: hipertension arterial controlada.";

export const REVIEW_DNI = "12345678A";
export const REVIEW_TELEFONO = "600-123-456";
export const REVIEW_EMAIL = "paciente1@example.com";
export const REVIEW_NHC = "00442315";

/** Existing REC-05 density fixture: six synthetic blocks, four identifiers each. */
export function buildHighVolumeText(): string {
  const blocks: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const dniLetter = "ABCDEFGH"[i];
    blocks.push(
      `Informe de seguimiento ${i + 1}. Documento del paciente: DNI 1234567${i}${dniLetter}. ` +
        `Telefono de contacto 600-123-45${i}. Correo paciente${i}@example.com. ` +
        `Historia numero NHC 0044231${i}. Diagnostico: hipertension arterial controlada.`
    );
  }
  return blocks.join("\n");
}

/** Select one or more files through the canonical input picker. */
export async function selectFiles(
  page: Page,
  files: FileInput | readonly FileInput[]
): Promise<void> {
  // The labelled file input only mounts once «Archivos y tablas» is active.
  // Toggle idempotently: no redundant click when files mode is already on.
  const filesMode = page.getByRole("button", {
    name: "Archivos y tablas",
    exact: true,
  });
  if ((await filesMode.getAttribute("aria-pressed")) !== "true") {
    await filesMode.click();
  }
  await page
    .getByLabel("Seleccionar archivos (TXT, PDF, DOCX, CSV, XLS, XLSX)")
    .setInputFiles(files as string | string[]);
}

/** Create a text job from the plain fixture and assert the shell fact. */
export async function createTextJob(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(PLAIN_TEXT_FIXTURE);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  // Issue #84 correction (spec F): the internal job kind is not permanent
  // header chrome, so the persistent header fact asserted here is the job NAME.
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText("Texto pegado");
}

/** Create a single-document job and assert the real Review landing. */
export async function createDocumentJob(page: Page, file: FileInput): Promise<void> {
  await page.goto("/");
  await selectFiles(page, file);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  // Issue #84 correction: the internal kind is not header chrome; the created
  // job's landing workspace is the witness.
  await expect(page.getByRole("region", { name: "Espacio de revisión" })).toBeVisible();
  await openDetailedReview(page);
}

/** Create a document-batch job and wait for the reads to settle onto Review. */
export async function createBatchJob(page: Page, files: readonly FileInput[]): Promise<void> {
  await page.goto("/");
  await selectFiles(page, files);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  // Issue #84 correction: the internal kind is not header chrome; the created
  // batch's landing workspace (installed once the reads settle) is the witness.
  await expect(page.getByRole("region", { name: "Espacio de revisión" })).toBeVisible();
}

/** Create a structured job from a committed CSV and assert the shell fact. */
export async function createStructuredJob(page: Page, csvPath: string): Promise<void> {
  await page.goto("/");
  await selectFiles(page, csvPath);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  // Issue #84 correction: the internal kind is not header chrome; the job NAME
  // (the structured file's name) is the persistent header fact.
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(path.basename(csvPath));
}

/** The Privacy Policy guidance list (POLICY-01 workspace; on demand, #84 CORA-84-01). */
export function policyGuidanceList(page: Page): Locator {
  return page.getByRole("list", { name: "Guía de políticas de privacidad" });
}

/**
 * Idempotently expand the on-demand detailed policy guidance (#84 CORA-84-01).
 * The toggle's accessible name is stable across states, so this is safe to
 * call whether the disclosure is closed or already open.
 */
export async function expandPolicyGuidance(page: Page): Promise<void> {
  const toggle = page.getByRole("button", { name: "Guía detallada de políticas" });
  if ((await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
  await expect(policyGuidanceList(page)).toBeVisible();
}

/** One rendered guidance card, located from the visible contract only. */
export function guidanceItem(page: Page, name: string): Locator {
  return policyGuidanceList(page)
    .getByRole("listitem")
    .filter({ has: page.getByText(name, { exact: true }) });
}

/** Open the real D026 detailed review, including its mobile route. */
export async function openDetailedReview(page: Page): Promise<void> {
  const categories = page.getByRole("region", { name: "Categorías detectadas" });
  await expect(page.getByRole("region", { name: "Espacio de revisión" })).toBeVisible();
  const tab = page
    .getByRole("group", { name: "Vista móvil de revisión" })
    .getByRole("button", { name: /Hallazgos/ });
  if ((await tab.isVisible()) && (await tab.getAttribute("aria-pressed")) !== "true")
    await tab.click();
  const disclosure = categories.getByText("Revisión detallada · C1", { exact: true });
  await expect(disclosure).toBeVisible();
  if (!(await disclosure.evaluate((el) => el.closest("details")?.open))) await disclosure.click();
  await expect(categories.getByRole("status", { name: "Progreso de la revisión" })).toBeVisible();
}
/**
 * Assert review progress facts through the real D026 route. The factual
 * counters live in the findings pane; on the mobile Documento/Hallazgos route
 * that pane can be temporarily hidden by the active tab, so this helper only
 * switches to the Hallazgos tab (and back) when the pane is not already
 * revealed. It never bypasses the UI to read hidden state.
 */
export async function expectProgressFacts(
  page: Page,
  ...texts: (string | RegExp)[]
): Promise<void> {
  const progress = page.getByRole("status", { name: "Progreso de la revisión" });
  const tabs = page.getByRole("group", { name: "Vista móvil de revisión" });
  const findingsTab = tabs.getByRole("button", { name: /Hallazgos/ });
  const documentTab = tabs.getByRole("button", { name: "Documento", exact: true });
  const wasVisible = await progress.isVisible();
  if (!wasVisible) await findingsTab.click();
  for (const text of texts) await expect(progress).toContainText(text);
  if (!wasVisible) await documentTab.click();
}

/** Open the comparative column inspector, without classifying anything. */
export async function openAdvancedColumns(page: Page): Promise<void> {
  const table = page.getByRole("table", { name: "Lista de clasificación de columnas" });
  const disclosure = page.getByText("Revisión avanzada", { exact: true });
  await expect(disclosure).toBeVisible();
  if (!(await table.isVisible())) await disclosure.click();
  await expect(table).toBeVisible();
}

/** Enter Review through the canonical text flow and wait for the detections.
 * Quiet shell (#84): job creation lands directly on Review and starts the one
 * local processing attempt, so no navigation click is needed. */
export async function gotoReviewWithDetections(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(REVIEW_FIXTURE_TEXT);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await openDetailedReview(page);
  await expect(
    page.getByRole("list", { name: "Hallazgos", exact: true }).getByRole("button")
  ).toHaveCount(4);
}

/** Keep the selected original through the current UI, including contextual confirmation. */
export async function keepOriginalThroughUi(page: Page): Promise<void> {
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  const decision = inspector.locator('dt:text-is("Decisión actual") + dd');
  const current = inspector.locator('dt:text-is("Original") + dd');
  const original = await current.innerText();
  const document = page.locator('[aria-label="Texto del documento con hallazgos"]');
  const start = await document.locator('button[aria-current="true"]').getAttribute("data-source-start");
  expect(start).toMatch(/^\d+$/);
  const occurrence = document.locator(`button[data-source-start="${start}"]`);
  const clinical = await page.getByRole("status", { name: "Resumen de hallazgos" }).isVisible();
  const confirmation = inspector.getByRole("group", { name: "Confirmar conservar original" });
  await inspector.getByRole("button", { name: "Conservar original", exact: true }).click();
  await expect.poll(async () =>
    (await confirmation.isVisible()) || (await occurrence.getAttribute("aria-label"))?.includes("Original conservado")
  ).toBe(true);
  if (await confirmation.isVisible()) {
    await confirmation.getByRole("button", { name: "Sí, conservar original", exact: true }).click();
  }
  // The committed decision and the effect advancing the inspector are separate renders.
  await expect(occurrence).toHaveAttribute("aria-label", /estado de la decisión: Original conservado/);
  if (clinical) {
    await expect(occurrence).not.toHaveAttribute("aria-current", "true");
    if (await occurrence.isVisible()) {
      await occurrence.click();
    } else {
      const entry = page.getByRole("list", { name: "Hallazgos", exact: true })
        .getByRole("button").filter({ hasText: original }).filter({ hasText: "Original conservado" });
      await expect(entry).toHaveCount(1);
      await entry.click();
    }
  }
  await expect(occurrence).toHaveAttribute("aria-current", "true");
  await expect(current).toHaveText(original);
  await expect(decision).toHaveText("Original conservado");
  await expect(confirmation).toHaveCount(0);
}

/** Apply the terminal decisions to the four known detections of the text flow. */
export async function completeReview(page: Page, restoreEmail = false): Promise<void> {
  await openDetailedReview(page);
  const detections = page.getByRole("list", { name: "Hallazgos", exact: true });
  const select = async (label: RegExp) => {
    await openDetailedReview(page);
    await detections.getByRole("button", { name: label }).click();
  };
  await select(new RegExp(REVIEW_DNI));
  await page.getByLabel("Sustitución").fill("[DNI-REVISADO]");
  await page.getByRole("button", { name: "Aplicar modificación" }).click();
  await select(new RegExp(REVIEW_EMAIL.replace(".", "\\.")));
  if (restoreEmail) await keepOriginalThroughUi(page);
  else await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await select(new RegExp(REVIEW_TELEFONO));
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await select(new RegExp(REVIEW_NHC));
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await openDetailedReview(page);
  await expect(page.getByRole("status", { name: "Progreso de la revisión" })).toContainText(
    "Pendientes: 0"
  );
}

/** Complete the whole text flow and land on Export. */
export async function gotoExportComplete(page: Page): Promise<void> {
  await gotoReviewWithDetections(page);
  await completeReview(page);
  await openPrivacyGate(page);
  const exportButton = page.getByRole("button", { name: "Ir al resultado" });
  await expect(exportButton).toBeEnabled();
  await exportButton.click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Tu información preparada" })
  ).toBeVisible();
}

/** Explicit diagnostic journey, including the optional disclosure on ready work. */
export async function openPrivacyGate(page: Page): Promise<void> {
  const summary = page.locator("details.sx-privacy-diagnostic:not([open]) > summary");
  if (await summary.isVisible()) await summary.click();
  await page.getByRole("button", { name: "Comprobación de privacidad", exact: true }).click();
}
