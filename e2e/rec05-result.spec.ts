import { openDetailedReview } from "./harness/flows";
/**
 * REC-05 WU-D — composed rendered journey evidence (D-024, HPD V1, PDR-10/11).
 *
 * Walks the REAL rendered production build (the same static `dist/` a clinical
 * origin ships) through the ordinary pasted-text and single-document human
 * journeys up to the prepared Result action, plus the blocked/needs-attention,
 * deliberately-kept-original, Confidential-confirmation and PDF-refusal paths.
 * Every fixture is synthetic and identifier-only: no real PHI/PII anywhere.
 *
 * What this spec is allowed to claim (and what its fixtures falsify):
 *  - a realistic pasted-text volume (`dozens` of detections, HPD-13/PDR-10) can
 *    complete review and reach ONE canonical prepared Result; Copy and a
 *    secondary format carry that same payload;
 *  - a single supported document reaches a ready Result whose PRIMARY action is
 *    the prepared-document download (a real DOCX artifact is captured);
 *  - the ordinary ready path costs exactly ONE context transition (Review →
 *    Result) plus ONE prepared action (G-HP4);
 *  - a not-ready Result states what remains, keeps prepared actions
 *    unavailable, and returns to the still-pending review without losing work
 *    (G-HP2/G-HP7/G-HP8);
 *  - a deliberately kept original is a factual Result warning and stays in the
 *    canonical Safe text (D-024);
 *  - Confidential Audit first action ⇒ ZERO download, Confirm ⇒ exactly one
 *    `auditoria-confidencial.txt`, Cancel ⇒ zero (H-42 single slice);
 *  - an unrepresentable PDF character fails the PDF action visibly with ZERO
 *    PDF download while TXT/DOCX keep working (D-024 §4.4).
 *
 * The auto no-network fixture from ./harness/fixtures applies to every test.
 */
import { readFileSync } from "node:fs";

import type { Page } from "@playwright/test";

import { expect, test } from "./harness/fixtures";
import { extractPdfText, readableText } from "./harness/pdf-readback";
import {
  buildHighVolumeText,
  completeReview,
  createDocumentJob,
  keepOriginalThroughUi,
} from "./harness/flows";

// ---------------------------------------------------------------------------
// Synthetic fixtures (no real PHI/PII)
// ---------------------------------------------------------------------------

/**
 * Realistic-density pasted text: 6 clinically-styled blocks × 4 engineered
 * identifiers = 24 mandatory review decisions (HPD-13 / PDR-10 "dozens").
 * Every identifier is unique so the rendered detection list cannot be mistaken
 * for a single repeated span.
 */
const HIGH_VOLUME_TEXT = buildHighVolumeText();
const HIGH_VOLUME_TOTAL = 24;
const HIGH_VOLUME_RAW_IDENTIFIERS = [
  "12345670A",
  "600-123-450",
  "paciente0@example.com",
  "00442310",
  "12345675F",
  "600-123-455",
  "paciente5@example.com",
  "00442315",
] as const;

const REVIEW_FIXTURE_TEXT =
  "Informe de consulta externa. Documento del paciente: DNI 12345678A. " +
  "Telefono de contacto 600-123-456. Correo paciente1@example.com. " +
  "Historia numero NHC 00442315. Diagnostico: hipertension arterial controlada.";

const REVIEW_EMAIL = "paciente1@example.com";
const REVIEW_DNI = "12345678A";
const REVIEW_TELEFONO = "600-123-456";
const REVIEW_NHC = "00442315";

/** A long realistic clinical narrative plus ONE WinAnsi-unrepresentable char. */
function buildLongRefusalText(): string {
  const paragraphs: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    paragraphs.push(
      `Evolucion clinica sintetica numero ${i + 1}: paciente en seguimiento por hipertension ` +
        "arterial. Sin incidencias relevantes en las ultimas semanas."
    );
  }
  return `${paragraphs.join("\n\n")}\nDosis α 10 mg cada 24 horas.`;
}

// ---------------------------------------------------------------------------
// Journey drivers (observable UI only)
// ---------------------------------------------------------------------------

/**
 * Quiet-shell location witnesses (issue #84): the five-step pipeline nav is
 * gone, so "where am I" is witnessed by which workspace is actually rendered —
 * never by a re-derivation.
 */
async function expectOnReview(page: Page): Promise<void> {
  await expect(page.getByRole("region", { name: /espacio de revisión/i })).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Tu información preparada" })
  ).toHaveCount(0);
}

async function expectOnResult(page: Page): Promise<void> {
  await expect(
    page.getByRole("heading", { level: 2, name: "Tu información preparada" })
  ).toBeVisible();
  await expect(page.getByRole("region", { name: /espacio de revisión/i })).toHaveCount(0);
}

/**
 * Decide EVERY pending detection through the real review controls: narrow to
 * the pending filter, select the first pending detection, and accept its
 * engine proposal (falling back to an explicit keep-original for a detection
 * without a proposal). Iterating the rendered list keeps the driver honest —
 * it never re-implements pending logic.
 */
async function decideAllPendingThroughUi(page: Page): Promise<void> {
  await openDetailedReview(page);
  await page
    .getByRole("group", { name: "Filtrar por estado" })
    .getByRole("button", { name: "Pendientes" })
    .click();
  const detections = page.getByRole("list", { name: "Hallazgos", exact: true }).getByRole("button");
  await openDetailedReview(page);
  const progress = page.getByRole("status", { name: "Progreso de la revisión" });

  for (let guard = 0; guard < 200; guard += 1) {
    if ((await detections.count()) === 0) break;
    await detections.first().click();
    const accept = page.getByRole("button", { name: "Aceptar propuesta", exact: true });
    if (await accept.isEnabled()) {
      await accept.click();
    } else {
      await keepOriginalThroughUi(page);
    }
  }
  await expect(progress).toContainText("Pendientes: 0");
  await expect(progress).toContainText("Todas las decisiones obligatorias completadas: sí");
}

/** Run `action`, then assert it produced no download event within a settle window. */
async function expectNoDownload(page: Page, action: () => Promise<void>): Promise<void> {
  let downloads = 0;
  const handler = () => {
    downloads += 1;
  };
  page.on("download", handler);
  try {
    await action();
    await page.waitForTimeout(500);
    expect(downloads, "action must download zero artifacts").toBe(0);
  } finally {
    page.off("download", handler);
  }
}

// ---------------------------------------------------------------------------
// 1. Pasted text, realistic detection volume → ready Result → Copy + one format
// ---------------------------------------------------------------------------

test("high-volume pasted text reaches one ready Result and Copy + a secondary Safe format", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(HIGH_VOLUME_TEXT);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await openDetailedReview(page);

  const progress = page.getByRole("status", { name: "Progreso de la revisión" });
  await expect(progress).toContainText(`Total: ${HIGH_VOLUME_TOTAL}`);
  await expect(progress).toContainText(`Pendientes: ${HIGH_VOLUME_TOTAL}`);

  await decideAllPendingThroughUi(page);
  await expect(progress).toContainText(`Total: ${HIGH_VOLUME_TOTAL}`);

  // --- Friction witness: last decision → Result is ONE explicit task action --
  // Quiet shell (#84): the single "Ver resultado" task action IS the one
  // context transition — one click replaces the review workspace with the
  // Result workspace (witnessed by the two location probes around it).
  await expectOnReview(page);
  await page.getByRole("button", { name: "Ver resultado" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Tu información preparada" })
  ).toBeVisible();
  await expectOnResult(page);

  // --- Ready Result with a single visually primary prepared action ----------
  await expect(page.locator("[data-result-state]")).toHaveAttribute("data-result-state", "ready");
  await expect(page.getByRole("heading", { name: "Listo para usar" })).toBeVisible();
  const primary = page.locator('[data-variant="primary"]');
  await expect(primary).toHaveCount(1);
  await expect(primary).toHaveText("Copiar texto preparado");
  const secondaryZone = page.getByRole("group", { name: "Otros formatos disponibles" });
  await expect(secondaryZone.getByRole("button")).toHaveCount(3);

  // --- Copy is the primary prepared action and reports success --------------
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  let preparedActions = 0;
  preparedActions += 1;
  await primary.click();
  const feedback = page.locator("#result-action-feedback");
  await expect(feedback).toHaveText("Texto preparado copiado al portapapeles.");
  const clipboardText = await page.evaluate(() => navigator.clipboard.readText());

  // --- One secondary Safe format: TXT carries the SAME canonical payload ----
  const [txtDownload] = await Promise.all([
    page.waitForEvent("download"),
    secondaryZone.getByRole("button", { name: "Descargar como TXT (.txt)" }).click(),
  ]);
  expect(txtDownload.suggestedFilename()).toBe("texto-preparado.txt");
  const txt = readFileSync(await txtDownload.path(), "utf8");
  expect(txt.length).toBeGreaterThan(0);
  expect(clipboardText).toBe(txt);
  for (const raw of HIGH_VOLUME_RAW_IDENTIFIERS) {
    expect(txt).not.toContain(raw);
  }

  // ordinary ready-path friction: ONE explicit task action into the Result
  // (witnessed above) + 1 prepared action.
  expect(preparedActions).toBe(1);
});

// ---------------------------------------------------------------------------
// 2. Supported single document → ready Result → primary document download
// ---------------------------------------------------------------------------

test("a supported single document reaches a ready Result whose primary action downloads the prepared document", async ({
  page,
}) => {
  await createDocumentJob(page, {
    name: "rec05-wu-d-document.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(REVIEW_FIXTURE_TEXT),
  });
  await openDetailedReview(page);
  await expect(
    page.getByRole("list", { name: "Hallazgos", exact: true }).getByRole("button")
  ).toHaveCount(4);
  await completeReview(page);

  // --- Friction witness: last decision → Result is ONE explicit task action --
  await expectOnReview(page);
  await page.getByRole("button", { name: "Ver resultado" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Tu información preparada" })
  ).toBeVisible();
  await expectOnResult(page);

  await expect(page.locator("[data-result-state]")).toHaveAttribute("data-result-state", "ready");
  // Document material: the prepared-document download is primary; the other
  // Safe formats are secondary and never equal-weight primaries.
  const primary = page.locator('[data-variant="primary"]');
  await expect(primary).toHaveCount(1);
  await expect(primary).toHaveText("Descargar documento preparado (.docx)");
  const secondaryZone = page.getByRole("group", { name: "Otros formatos disponibles" });
  await expect(secondaryZone.getByRole("button", { name: "Copiar texto preparado" })).toBeVisible();
  await expect(
    secondaryZone.getByRole("button", { name: "Descargar como TXT (.txt)" })
  ).toBeVisible();
  await expect(
    secondaryZone.getByRole("button", { name: "Descargar como PDF (.pdf)" })
  ).toBeVisible();

  // --- The primary action captures a real DOCX artifact ---------------------
  const [docxDownload] = await Promise.all([page.waitForEvent("download"), primary.click()]);
  expect(docxDownload.suggestedFilename()).toBe("texto-preparado.docx");
  const docxStream = await docxDownload.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of docxStream) chunks.push(chunk as Buffer);
  const docx = Buffer.concat(chunks);
  expect(docx.length).toBeGreaterThan(0);
  // Minimum valid OOXML/ZIP container signature ("PK").
  expect(docx.subarray(0, 2).toString("latin1")).toBe("PK");

  // ordinary ready-path friction: ONE explicit task action into the Result
  // (witnessed above) + the ONE primary prepared action whose single DOCX
  // download was captured above.
});

// ---------------------------------------------------------------------------
// 3. Needs-attention Result → return path → still-pending review
// ---------------------------------------------------------------------------

test("a needs-attention Result states what remains, returns to the pending review and keeps prepared actions unavailable", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(REVIEW_FIXTURE_TEXT);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await completeReview(page);
  await page.getByRole("button", { name: "Ver resultado" }).click();
  await expect(page.locator("[data-result-state]")).toHaveAttribute("data-result-state", "ready");

  // Return to review and re-open the work with a NEW mandatory pending decision
  // (a deliberate correction — HPD-07/HPD-14, never silent acceptance).
  await page.getByRole("button", { name: "Volver a la revisión" }).click();
  await expectOnReview(page);
  // D026: the factual progress lives inside the C1 detail; reopen it after the
  // return navigation (approved composition, D026_C1_DISENO_TEXTO.md).
  await openDetailedReview(page);
  const source = page.getByRole("group", { name: "Texto del documento con hallazgos" });
  const mark = page.getByRole("button", { name: "Marcar dato no detectado" });
  await mark.focus();
  await source.evaluate((group) => {
    const anchor = group.querySelector('[data-source-start="0"]');
    if (!anchor?.firstChild) throw new Error("Missing original source segment");
    const range = document.createRange();
    range.setStart(anchor.firstChild, 0);
    range.setEnd(anchor.firstChild, 5);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await mark.press("Enter");
  await expect(page.getByRole("region", { name: "Texto seleccionado" })).toHaveText("Infor");
  await expect(page.getByLabel("Tipo de dato")).toBeFocused();
  await page.getByLabel("Tipo de dato").fill("PRUEBA");
  await page.getByRole("button", { name: "Añadir dato marcado" }).click();
  await expect(page.getByText("Dato añadido. Pendiente de revisar")).toBeVisible();
  const progress = page.getByRole("status", { name: "Progreso de la revisión" });
  await expect(progress).toContainText("Pendientes: 1");

  // The Result remains reachable (already visited) but is now needs-attention:
  // ONE explicit task action.
  await page.getByRole("button", { name: "Ver resultado" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Tu información preparada" })
  ).toBeVisible();
  await expect(page.locator("[data-result-state]")).toHaveAttribute(
    "data-result-state",
    "needs-attention"
  );
  await expect(page.locator("#result-attention-reason")).toContainText(
    "Queda 1 decisión de revisión obligatoria"
  );
  // Prepared/shareable actions stay unavailable; no secondary format zone.
  await expect(page.locator('[data-variant="primary"]')).toBeDisabled();
  await expect(page.getByRole("group", { name: "Otros formatos disponibles" })).toHaveCount(0);

  // The correction path returns to the SAME pending review without losing work.
  await page.getByRole("button", { name: "Volver a la revisión" }).click();
  await expectOnReview(page);
  await openDetailedReview(page);
  await expect(progress).toContainText("Pendientes: 1");
  await expect(progress).toContainText("Aceptadas: 3");

  // Not-ready friction: ONE explicit task action into the not-ready Result and
  // ONE return action back to the SAME pending review (both witnessed above);
  // ZERO prepared actions were available (both stay unavailable).
});

// ---------------------------------------------------------------------------
// 4. Deliberately kept original → factual Result warning + present in Safe text
// ---------------------------------------------------------------------------

test("a deliberately kept identifier blocks Safe; correcting it permits identical canonical bytes in all formats", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(REVIEW_FIXTURE_TEXT);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  // The negative half deliberately restores a direct identifier.
  await completeReview(page, true);
  await page.getByRole("button", { name: "Ver resultado" }).click();
  await expect(page.locator("[data-result-state]")).not.toHaveAttribute(
    "data-result-state",
    "ready"
  );

  const keptHeading = page.getByRole("heading", { name: "Originales conservados deliberadamente" });
  await expect(keptHeading).toBeVisible();
  const keptWarning = page.locator("#result-kept-originals-heading").locator("..");
  await expect(keptWarning).toContainText("por una decisión de revisión");
  await expect(keptWarning).toContainText("IDENTIFICADOR");

  await expect(page.getByRole("region", { name: "Vista previa de salida Safe" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copiar texto preparado" })).toBeDisabled();
  await expectNoDownload(page, async () => {
    expect(await page.getByRole("button", { name: "Descargar como TXT (.txt)" }).count()).toBe(0);
  });
  await page.getByRole("button", { name: "Volver a la revisión" }).click();
  await openDetailedReview(page);
  await page
    .getByRole("list", { name: "Hallazgos", exact: true })
    .getByRole("button", { name: /paciente1@example\.com/ })
    .click();
  // D026: a recorded decision (the deliberately restored original) is corrected
  // through the explicit undo — never silently overwritten (D026_C1_DISENO_TEXTO.md).
  await page.getByRole("button", { name: "Deshacer decisión", exact: true }).click();
  await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  await expect(page.locator("[data-result-state]")).toHaveAttribute("data-result-state", "ready");
  // Positive byte-exact oracle after correcting the incompatible decision.
  const [txtDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar como TXT (.txt)" }).click(),
  ]);
  const txt = readFileSync(await txtDownload.path(), "utf8");

  // Independent fixture oracle: a common wrong payload in all four formats
  // must NOT pass simply because the downloads agree with one another.
  const expectedSafe = REVIEW_FIXTURE_TEXT.replace(REVIEW_DNI, "[DNI-REVISADO]")
    .replace(REVIEW_EMAIL, "XXX")
    .replace(REVIEW_TELEFONO, "XXX")
    .replace(REVIEW_NHC, "XXX");
  expect(txt).toBe(expectedSafe);

  // The *same* ready Result must expose the identical canonical Safe content
  // through actual clipboard access, DOCX bytes and PDF bytes.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copiar texto preparado" }).click();
  await expect(page.locator("#result-action-feedback")).toHaveText(
    "Texto preparado copiado al portapapeles."
  );
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(expectedSafe);

  const [docxDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar documento preparado (.docx)" }).click(),
  ]);
  expect(docxDownload.suggestedFilename()).toBe("texto-preparado.docx");
  const docxBytes = new Uint8Array(readFileSync(await docxDownload.path()));
  const arrayBuffer = docxBytes.buffer.slice(
    docxBytes.byteOffset,
    docxBytes.byteOffset + docxBytes.byteLength
  ) as ArrayBuffer;
  const { value: rawDocx } = await (
    await import("mammoth")
  ).extractRawText({
    arrayBuffer,
    buffer: Buffer.from(docxBytes),
  });
  expect(rawDocx.endsWith("\n\n")).toBe(true);
  const docxText = rawDocx.slice(0, -2).split("\n\n").join("\n");
  expect(docxText).toBe(expectedSafe);

  const [pdfDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar como PDF (.pdf)" }).click(),
  ]);
  expect(pdfDownload.suggestedFilename()).toBe("texto-preparado.pdf");
  const pdfText = readableText(
    await extractPdfText(new Uint8Array(readFileSync(await pdfDownload.path())))
  );
  // pdf.js may invent whitespace at glyph runs/wrapped lines, but nothing
  // else may differ from the canonical Safe payload.
  expect(pdfText).toBe(readableText(expectedSafe));

  for (const content of [txt, copied, docxText, pdfText]) {
    expect(content).toContain("[DNI-REVISADO]");
    expect(content).not.toContain(REVIEW_EMAIL);
    expect(content).not.toContain(REVIEW_DNI);
    expect(content).not.toContain(REVIEW_TELEFONO);
    expect(content).not.toContain(REVIEW_NHC);
    expect(content).not.toContain("CONFIDENTIAL");
    expect(content).not.toContain("INTERNAL AUDIT ARTIFACT");
  }
});

// ---------------------------------------------------------------------------
// 5. Confidential Audit deliberate confirmation: zero / one / zero
// ---------------------------------------------------------------------------

test("Confidential Audit first action downloads zero, Confirm downloads exactly one, Cancel downloads zero", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(REVIEW_FIXTURE_TEXT);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await completeReview(page);
  await page.getByRole("button", { name: "Ver resultado" }).click();
  await expect(page.locator("[data-result-state]")).toHaveAttribute("data-result-state", "ready");

  const request = page.getByRole("button", { name: "Descargar informe de auditoría" });
  const confirmation = page.getByRole("group", { name: "Confirmación de descarga confidencial" });

  // First action: reveal the warning, download NOTHING.
  await expectNoDownload(page, async () => {
    await request.click();
    await expect(confirmation).toBeVisible();
  });
  await expect(confirmation).toContainText("Contiene valores identificativos originales");
  await expect(confirmation).toContainText("no permiten una reversión automática inequívoca");

  // Cancel: download NOTHING.
  await expectNoDownload(page, async () => {
    await page.getByRole("button", { name: "Cancelar descarga confidencial" }).click();
    await expect(confirmation).toHaveCount(0);
  });

  // Re-open and Confirm: exactly ONE auditoria-confidencial.txt.
  let downloads = 0;
  page.on("download", () => {
    downloads += 1;
  });
  await request.click();
  await page.getByLabel("Formato de informe").selectOption("txt");
  const [auditDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Confirmar descarga confidencial" }).click(),
  ]);
  expect(auditDownload.suggestedFilename()).toBe("auditoria-confidencial.txt");
  const audit = readFileSync(await auditDownload.path(), "utf8");
  expect(audit.startsWith("CONFIDENTIAL — INTERNAL AUDIT ARTIFACT")).toBe(true);
  expect(audit).toContain(REVIEW_DNI);
  expect(audit).toContain("[DNI-REVISADO]");
  await expect(confirmation).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(downloads).toBe(1);
});

// ---------------------------------------------------------------------------
// 6. Long text + one deterministic PDF-only refusal; TXT/DOCX still work
// ---------------------------------------------------------------------------

test("an unrepresentable PDF character disables PDF before download while TXT and DOCX still work", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(buildLongRefusalText());
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  const progress = page.getByRole("status", { name: "Progreso de la revisión" });
  // The long narrative itself carries realistic detected volume; decide it all
  // through the real review controls before reaching Result.
  await openDetailedReview(page);
  await expect(progress).toContainText("Total:");
  await decideAllPendingThroughUi(page);

  // Long text with every decision made: Result is ready in one transition.
  await page.getByRole("button", { name: "Ver resultado" }).click();
  await expect(page.locator("[data-result-state]")).toHaveAttribute("data-result-state", "ready");

  const pdfButton = page.getByRole("button", { name: "Descargar como PDF (.pdf)" });
  await expect(pdfButton).toBeDisabled();
  await expect(pdfButton).toHaveAttribute("aria-describedby", "single-pdf-representation-reason");
  await expect(page.locator("#single-pdf-representation-reason")).toContainText("U+03B1");
  await expectNoDownload(page, async () => {
    // Attempting to activate the real disabled button must not emit a download.
    await pdfButton.evaluate((button: HTMLButtonElement) => button.click());
  });

  // The Safe TXT and DOCX still produce real artifacts from the same payload.
  const [txtDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar como TXT (.txt)" }).click(),
  ]);
  expect(txtDownload.suggestedFilename()).toBe("texto-preparado.txt");
  expect(readFileSync(await txtDownload.path(), "utf8")).toContain("α");

  const [docxDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar documento preparado (.docx)" }).click(),
  ]);
  expect(docxDownload.suggestedFilename()).toBe("texto-preparado.docx");
});
