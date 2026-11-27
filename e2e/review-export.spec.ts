import { expectProgressFacts, openDetailedReview } from "./harness/flows";
/**
 * Review / Safe Output / Confidential Audit contracts E2E (Work Order T21 #25;
 * SPEC_V4_QUALITY_SECURITY_DEPLOY.md §1 E2E list, D-004/D-005/D-009).
 *
 * Observable behavior only, driven through the real UI and asserted against
 * the real authorities (ReviewSession-derived gate, downloads): the test does
 * NOT re-implement pending logic, final text computation or detection
 * internals. The synthetic fixture is fully known, so the expected Safe
 * Output is derived here by plain string surgery on the fixture itself and
 * must equal the artifact byte-for-byte.
 *
 * Contracts covered:
 *  - a modified decision appears in the final output;
 *  - a restored direct identifier blocks Safe until explicitly corrected;
 *  - a manual detection affects the final output;
 *  - mandatory pending review blocks the export gate (fail-closed);
 *  - Safe Output contains no prohibited raw fixture PII and no
 *    correspondence/audit artifact content;
 *  - Confidential Audit is distinctly labelled and carries the mapping.
 */
import { readFileSync } from "node:fs";

import { expect, test } from "./harness/fixtures";

const FIXTURE_TEXT =
  "Informe de consulta externa. Documento del paciente: DNI 12345678A. " +
  "Telefono de contacto 600-123-456. Correo paciente1@example.com. Historia numero NHC 00442315. " +
  "Diagnostico: hipertension arterial controlada. Se pauta enalapril 10 mg cada 24 horas.";

const DNI = "12345678A";
const TELEFONO = "600-123-456";
const EMAIL = "paciente1@example.com";
const NHC = "00442315";
const MANUAL_SPAN = "enalapril";
const DNI_REPLACEMENT = "[DNI-REVISADO]";
const MANUAL_REPLACEMENT = "[FARMACO-REVISADO]";

/** Apply the exact decisions of this spec to the fixture text. */
function expectedSafeOutput(): string {
  return FIXTURE_TEXT.replace(DNI, DNI_REPLACEMENT)
    .replace(TELEFONO, "")
    .replace(EMAIL, "")
    .replace(NHC, "")
    .replace(MANUAL_SPAN, MANUAL_REPLACEMENT);
}

for (const width of [375, 1280]) {
  test(`review decisions drive the export gate and the canonical Safe Output (${width}px)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    const capture = async (name: string) => {
      const path = testInfo.outputPath(`${name}.png`);
      await page.screenshot({ path });
      await testInfo.attach(name, { path, contentType: "image/png" });
    };
    const noOverflow = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    };
    await page.goto("/");
    await page.getByRole("textbox", { name: "Pegar texto" }).fill(FIXTURE_TEXT);
    await page.getByRole("button", { name: "Crear trabajo" }).click();

    await openDetailedReview(page);
    const progress = page.getByRole("status", { name: "Progreso de la revisión" });
    const detections = page
      .getByRole("list", { name: "Hallazgos", exact: true })
      .getByRole("button");

    // The engine found exactly the four known identifiers of the fixture.
    await expect(detections).toHaveCount(4);
    await expect(progress).toContainText("Total: 4");
    await expect(progress).toContainText("Pendientes: 4");
    await expect(progress).toContainText("Todas las decisiones obligatorias completadas: no");

    // --- Export gate is fail-closed while decisions are pending -------------
    await page.getByRole("button", { name: "Comprobación de privacidad" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "La descarga segura está bloqueada mientras 4 decisiones de revisión obligatorias están pendientes."
    );
    await page.getByRole("button", { name: "Volver a la revisión" }).click();
    await openDetailedReview(page);

    const selectDetection = (label: RegExp) =>
      page
        .getByRole("list", { name: "Hallazgos", exact: true })
        .getByRole("button", { name: label })
        .click();

    // Modified: the reviewer rewrites the DNI replacement.
    await selectDetection(new RegExp(DNI));
    await page.getByLabel("Sustitución").fill(DNI_REPLACEMENT);
    const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
    const keep = page.getByRole("button", { name: "Conservar original", exact: true });
    const back = page.getByRole("button", { name: "Volver a hallazgos" });
    const returnToList = async () => {
      await back.focus();
      await back.press("Enter");
      const list = page.getByRole("region", { name: "Lista de hallazgos" });
      await expect(list).toBeFocused();
      await expect(list).toBeInViewport();
      expect(await list.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe(
        "none"
      );
      await noOverflow();
    };
    if (width === 375) {
      // D026 mobile route: selecting from the list reveals the document view
      // with the decision controls directly; the D025 intermediate jump
      // button only exists while the findings tab is the active pane.
      await expect(inspector).toBeVisible();
    } else {
      await expect(back).toBeHidden();
    }
    await keep.focus();
    await keep.press("Enter");
    const confirmation = page.getByRole("group", { name: "Confirmar conservar original" });
    // D026/E truthful consequence copy: a kept original stays in the review and
    // an incompatible direct identifier blocks the Safe output at the Gate.
    await expect(confirmation).toContainText(
      "El original permanece en la revisión. Si contiene un identificador directo o un dato incompatible con la finalidad, la comprobación de privacidad bloqueará la salida."
    );
    await expect(confirmation).not.toContainText(DNI);
    await expect(page.getByRole("button", { name: "Cancelar", exact: true })).toBeFocused();
    await expectProgressFacts(page, "Original conservado: 0", "Pendientes: 4");
    await noOverflow();
    await capture("contextual-consequence");
    await page.getByRole("button", { name: "Cancelar", exact: true }).press("Escape");
    await expect(confirmation).toHaveCount(0);
    await expect(keep).toBeFocused();
    await expect(page.getByLabel("Sustitución")).toHaveValue(DNI_REPLACEMENT);
    await expectProgressFacts(page, "Original conservado: 0");
    if (width === 375) await returnToList();
    await keep.focus();
    await keep.press("Enter");
    await page.getByRole("button", { name: "Sí, conservar original" }).press("Enter");
    await expect(keep).toBeFocused();
    // D026 autoavance: the confirmed keep advances to the next pending
    // (navigation only, never a decision), so the recorded decision is
    // verified through the factual counters and the explicit return to the
    // kept finding below (D026_C1_DISENO_TEXTO.md: vuelta y corrección).
    await expectProgressFacts(page, "Original conservado: 1", "Pendientes: 3");
    await capture("confirmed-current-decision");
    if (width === 375) {
      await returnToList();
      await capture("keyboard-return-to-detections");
    }
    // Confirmed decisions remain correctable using the ordinary controls:
    // return to the kept finding through the real list route first.
    await selectDetection(new RegExp(DNI));
    await expect(inspector).toContainText(/Decisión actual\s*Original conservado/);
    await page.getByLabel("Sustitución").fill(DNI_REPLACEMENT);
    await page.getByRole("button", { name: "Aplicar modificación" }).click();
    await expectProgressFacts(page, "Modificadas: 1");

    // Restored: the email original is EXPLICITLY kept by reviewer decision.
    if (width === 375) await returnToList();
    await selectDetection(new RegExp(EMAIL.replace(".", "\\.")));
    await page.getByRole("button", { name: "Conservar original", exact: true }).click();
    await expectProgressFacts(page, "Original conservado: 0");
    await page.getByRole("button", { name: "Sí, conservar original" }).click();
    await expectProgressFacts(page, "Original conservado: 1");

    // Accepted: phone and NHC disappear from the final text (deletion proposals).
    if (width === 375) await returnToList();
    await selectDetection(new RegExp(TELEFONO.replace("-", "-")));
    await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
    if (width === 375) await returnToList();
    await selectDetection(new RegExp(NHC));
    await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
    await expectProgressFacts(page, "Pendientes: 0");

    // --- Manual detection affects the final output --------------------------
    const mark = page.getByRole("button", { name: "Marcar dato no detectado" });
    const source = page.getByRole("group", { name: "Texto del documento con hallazgos" });
    const form = page.getByRole("form", { name: "Marcar dato" });
    const captureSource = async () => {
      await mark.scrollIntoViewIfNeeded();
      await mark.focus();
      // Native browser selection of the known synthetic source span 218–227.
      // This witnesses Range/Selection mapping, not a claimed pointer drag.
      await source.evaluate((group) => {
        const anchor = Array.from(group.querySelectorAll<HTMLElement>("[data-source-start]")).find(
          (element) =>
            Number(element.dataset.sourceStart) <= 218 &&
            Number(element.dataset.sourceStart) + (element.textContent?.length ?? 0) >= 227
        );
        if (!anchor?.firstChild) throw new Error("Missing original enalapril source segment");
        const range = document.createRange();
        range.setStart(anchor.firstChild, 218 - Number(anchor.dataset.sourceStart));
        range.setEnd(anchor.firstChild, 227 - Number(anchor.dataset.sourceStart));
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
      });
      const beforeScroll = await page.evaluate(() => window.scrollY);
      await mark.press("Enter");
      await expect(page.getByLabel("Tipo de dato")).toBeFocused();
      await expect(form).toBeInViewport({ ratio: 1 });
      await expect(form.getByRole("region", { name: "Texto seleccionado" })).toHaveText(
        MANUAL_SPAN
      );
      await expect(form.locator('input[type="number"]')).toHaveCount(0);
      await expect(form.getByRole("button", { name: "Cancelar", exact: true })).toBeInViewport();
      await expect(form.getByRole("button", { name: "Añadir dato marcado" })).toBeInViewport();
      if (width === 375)
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(beforeScroll);
      await noOverflow();
    };
    await captureSource();
    await page.getByLabel("Tipo de dato").fill("Tipo cancelado");
    await capture("manual-captured-panel");
    await form.getByRole("button", { name: "Cancelar", exact: true }).press("Enter");
    await expect(form).toHaveCount(0);
    await expect(mark).toBeFocused();
    await expect(mark).toBeInViewport();
    await expectProgressFacts(page, "Total: 4", "Pendientes: 0");
    await noOverflow();
    await captureSource();
    await page.getByLabel("Tipo de dato").fill("FARMACO");
    await form.getByRole("button", { name: "Añadir dato marcado" }).press("Enter");
    await expect(page.getByText("Dato añadido. Pendiente de revisar")).toBeVisible();
    const reviewMarked = page.getByRole("button", { name: "Revisar dato marcado" });
    await expect(reviewMarked).toBeFocused();
    await expect(reviewMarked).toBeInViewport();
    await noOverflow();
    await capture("manual-pending-next-action");
    await expectProgressFacts(page, "Total: 5", "Manuales: 1", "Pendientes: 1");

    await reviewMarked.press("Enter");
    await expect(inspector).toBeFocused();
    await expect(inspector).toContainText(MANUAL_SPAN);
    await page.getByLabel("Sustitución").fill(MANUAL_REPLACEMENT);
    await page.getByRole("button", { name: "Aplicar modificación" }).click();

    await expectProgressFacts(page, "Todas las decisiones obligatorias completadas: sí");

    // --- Privacy Gate: factual summary with kept-original warnings ----------
    await page.getByRole("button", { name: "Comprobación de privacidad" }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    const warnings = page.getByRole("list", { name: "Avisos de originales conservados" });
    await expect(warnings).toContainText("Original conservado");
    const summary = page.getByRole("group", { name: "Datos del resumen de la revisión" });
    await expect(summary).toContainText("2 aceptados, 2 modificados");
    await expect(summary).toContainText("Originales conservados (restaurados): 1");

    // --- Export: two separate artifacts -------------------------------------
    await page.getByRole("button", { name: "Ir al resultado" }).click();
    const resultWarning = page.getByRole("region", {
      name: "Originales conservados deliberadamente",
    });
    const primary = page.getByRole("button", { name: "Copiar texto preparado" });
    await primary.scrollIntoViewIfNeeded();
    await expect(resultWarning).toBeInViewport();
    await expect(primary).toBeInViewport();
    await expect(resultWarning).toContainText(
      "Se conservó el texto original de tipo «IDENTIFICADOR»"
    );
    await expect(resultWarning).not.toContainText(EMAIL);
    const warningBox = await resultWarning.boundingBox();
    const primaryBox = await primary.boundingBox();
    expect(warningBox!.y + warningBox!.height).toBeLessThan(primaryBox!.y);
    expect(primaryBox!.y - warningBox!.y).toBeLessThan(400);
    await noOverflow();
    await capture("result-warning-primary-action");
    // A retained direct identifier blocks Safe until explicitly corrected.
    await expect(primary).toBeDisabled();
    await expect(page.getByRole("region", { name: "Vista previa de salida Safe" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Descargar como TXT (.txt)" })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Descargar informe de auditoría" })
    ).toBeEnabled();
    await page.getByRole("button", { name: "Volver a la revisión" }).click();
    await openDetailedReview(page);
    await selectDetection(new RegExp(EMAIL.replace(".", "\\.")));
    await page.getByRole("button", { name: "Deshacer decisión", exact: true }).click();
    await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
    await expectProgressFacts(page, "Original conservado: 0", "Pendientes: 0");
    await page.getByRole("button", { name: "Comprobación de privacidad" }).click();
    await page.getByRole("button", { name: "Ir al resultado" }).click();
    await expect(page.locator("[data-result-state]")).toHaveAttribute("data-result-state", "ready");
    const safeButton = page.getByRole("button", { name: "Descargar como TXT (.txt)" });
    await expect(safeButton).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Descargar informe de auditoría" })
    ).toBeEnabled();
    // PDR-08: Spanish zone copy; the English marker is the payload authority
    // (asserted below against the downloaded audit artifact).
    await expect(page.getByText("Confidencial — artefacto interno de auditoría")).toBeVisible();

    const [safeDownload] = await Promise.all([page.waitForEvent("download"), safeButton.click()]);
    expect(safeDownload.suggestedFilename()).toBe("texto-preparado.txt");
    const safeOutput = readFileSync(await safeDownload.path(), "utf8");

    // Byte-exact derivation from the final review state: modified and manual
    // replacements present, accepted deletions gone.
    expect(safeOutput).toBe(expectedSafeOutput());
    // No prohibited raw fixture PII remains.
    expect(safeOutput).not.toContain(DNI);
    expect(safeOutput).not.toContain(TELEFONO);
    expect(safeOutput).not.toContain(NHC);
    // Corrected direct identifier is absent from the actual Safe bytes.
    expect(safeOutput).not.toContain(EMAIL);
    // No audit artifact content may ride along on the safe artifact.
    expect(safeOutput).not.toContain("CONFIDENTIAL");

    // H-42 single slice (REC-05 WU-C): the first Confidential click reveals the
    // deliberate Spanish warning and downloads NOTHING; explicit Confirm then
    // produces exactly one artifact.
    await page.getByRole("button", { name: "Descargar informe de auditoría" }).click();
    await expect(
      page.getByRole("group", { name: "Confirmación de descarga confidencial" })
    ).toBeVisible();
    await page.getByLabel("Formato de informe").selectOption("txt");
    const [auditDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Confirmar descarga confidencial" }).click(),
    ]);
    expect(auditDownload.suggestedFilename()).toBe("auditoria-confidencial.txt");
    const audit = readFileSync(await auditDownload.path(), "utf8");

    // Distinctly labelled, carries the original↔replacement mapping.
    expect(audit.startsWith("CONFIDENTIAL — INTERNAL AUDIT ARTIFACT")).toBe(true);
    expect(audit).toContain(DNI);
    expect(audit).toContain(DNI_REPLACEMENT);
    expect(audit).not.toBe(safeOutput);
  });
}
