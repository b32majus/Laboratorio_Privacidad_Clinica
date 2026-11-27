import { openDetailedReview } from "./harness/flows";
/** Issue #83: bounded real-build task visibility and explicit per-item continuity. */
import { expect, test } from "./harness/fixtures";
import { buildHighVolumeText, keepOriginalThroughUi } from "./harness/flows";

import type { Locator, Page } from "@playwright/test";

/**
 * Pane zone order of a live Review grid, read from the real DOM source order.
 * The approved D026 clinical composition (D026_C1_DISENO_TEXTO.md, GO visual
 * Sil 25/11) nests the three panes inside the aside/main columns instead of
 * making them direct grid children, so the zones are located by their own
 * container classes in document order.
 */
function gridZoneOrder(scope: Locator): Promise<string[]> {
  return scope.evaluate((grid) =>
    Array.from(
      grid.querySelectorAll(".sx-review-document, .sx-review-findings, .sx-review-inspector")
    ).map((child): string => {
      if (child.classList.contains("sx-review-document")) return "document";
      if (child.classList.contains("sx-review-findings")) return "findings";
      return "inspector";
    })
  );
}

/**
 * First sequential-Tab entrance into each of the three live Review zones, from
 * a deterministic blurred origin. Detects the closest zone ancestor of the real
 * `document.activeElement`; never programmatically focuses a pane.
 */
async function tabZoneEntranceOrder(
  page: Page,
  options: { stopAfter?: number; limit?: number } = {}
): Promise<string[]> {
  const { stopAfter = 3, limit = 250 } = options;
  const mobileTabs = page.getByRole("group", { name: "Vista móvil de revisión" });
  if (await mobileTabs.isVisible())
    await mobileTabs.getByRole("button", { name: /Hallazgos/ }).focus();
  else await page.getByRole("link", { name: "Saltar al contenido principal" }).focus();
  const seen: string[] = [];
  for (let i = 0; i < limit && seen.length < stopAfter; i += 1) {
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

function activeDescriptor(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return "none";
    return active.id ? `#${active.id}` : active.tagName.toLowerCase();
  });
}

for (const width of [375, 1280]) {
  test(`current Review task and explicit navigation remain usable (${width}×800)`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await page.getByRole("textbox", { name: "Pegar texto" }).fill(buildHighVolumeText());
    await page.getByRole("button", { name: "Crear trabajo" }).click();
    await openDetailedReview(page);

    const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
    const decision = inspector.locator('dt:text-is("Decisión actual") + dd');
    const context = inspector.locator('dt:text-is("Contexto original") + dd');
    const currentOriginal = inspector.locator('dt:text-is("Original") + dd');
    const next = inspector.getByRole("button", { name: "Siguiente pendiente" });
    const previous = inspector.getByRole("button", { name: "Anterior pendiente" });
    const accept = inspector.getByRole("button", { name: "Aceptar propuesta", exact: true });
    const progress = page.getByRole("status", { name: "Progreso de la revisión" });
    const pendingCount = page.getByRole("status", { name: "Resumen de hallazgos" });
    const noOverflow = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    };
    const capture = async (name: string) => {
      const path = testInfo.outputPath(`${name}.png`);
      await page.screenshot({ path });
      await testInfo.attach(name, { path, contentType: "image/png" });
    };

    await expect(progress).toContainText("Total: 24");
    await expect(pendingCount).toContainText(/24\s*Pendientes de revisión/);
    await expect(currentOriginal).toHaveText("12345670A");
    await expect(decision).toHaveText("Pendiente");
    await expect(previous).toBeDisabled();
    // D026 task-first entry (D026_C1_DISENO_TEXTO.md, GO visual Sil 25/11):
    // the categories panel is the first-viewport task and the highlighted
    // document context is visible, without horizontal overflow. The decision
    // inspector is reached through the real selection interaction below, not
    // by a pre-scrolled dashboard.
    await expect(page.getByRole("region", { name: "Categorías detectadas" })).toBeInViewport();
    if (width === 1280) {
      // Desktop D026 columns: the highlighted document context is part of the
      // first viewport. On mobile the Hallazgos tab hides the document pane.
      await expect(
        page.getByRole("group", { name: "Texto del documento con hallazgos" })
      ).toBeInViewport();
    }
    await noOverflow();
    await capture("entry-current-task");

    // The decision controls come forward through the real selection route.
    await page
      .getByRole("list", { name: "Hallazgos", exact: true })
      .getByRole("button", { name: /12345670A/ })
      .click();
    await accept.scrollIntoViewIfNeeded();
    await expect(accept).toBeInViewport({ ratio: 1 });
    await expect(context).toBeInViewport({ ratio: 1 });
    await expect(next).toBeInViewport({ ratio: 1 });

    await next.focus();
    await next.press("Alt+ArrowDown");
    await expect(currentOriginal).toHaveText("600-123-450");
    await expect(next).toBeFocused();
    await expect(pendingCount).toContainText(/24\s*Pendientes de revisión/);
    // D026 autoavance (D026_C1_DISENO_TEXTO.md GO): a confirmed decision
    // advances the selection to the next pending in text order — navigation
    // only, never an implicit decision.
    await next.press("a");
    await expect(pendingCount).toContainText(/23\s*Pendientes de revisión/);
    await expect(currentOriginal).toHaveText("paciente0@example.com");
    await expect(decision).toHaveText("Pendiente");
    await next.press("m");
    const replacement = page.getByLabel("Sustitución");
    await expect(replacement).toBeFocused();
    await replacement.fill("CONTACTO REVISADO");
    await replacement.press("Alt+ArrowDown");
    await expect(replacement).toHaveValue("CONTACTO REVISADO");
    await expect(currentOriginal).toHaveText("paciente0@example.com");
    await next.click();
    await expect(inspector.getByRole("alert")).toContainText("Hay un borrador sin guardar");
    await expect(inspector).toBeFocused();
    await expect(inspector.getByRole("alert")).toBeInViewport();
    await page.getByRole("button", { name: "Aplicar modificación" }).click();
    await expect(pendingCount).toContainText(/22\s*Pendientes de revisión/);
    await expect(currentOriginal).toHaveText("12345671B");
    await expect(decision).toHaveText("Pendiente");
    await previous.click();
    await expect(currentOriginal).toHaveText("00442310");
    await next.click();
    await expect(currentOriginal).toHaveText("12345671B");
    await next.press("k");
    const confirmation = inspector.getByRole("group", { name: "Confirmar conservar original" });
    await expect(confirmation).toBeVisible();
    const cancel = confirmation.getByRole("button", { name: "Cancelar", exact: true });
    await expect(cancel).toBeFocused();
    await cancel.press("a");
    await cancel.press("Alt+ArrowDown");
    await expect(currentOriginal).toHaveText("12345671B");
    await expect(decision).toHaveText("Pendiente");
    await cancel.press("Enter");
    await keepOriginalThroughUi(page);
    await expect(decision).toHaveText("Original conservado");
    // Every earlier detection is decided, so the only previous pending is the
    // first one — the explicit continuity witness.
    await previous.click();
    await expect(currentOriginal).toHaveText("00442310");
    await previous.click();
    await expect(currentOriginal).toHaveText("12345670A");
    await noOverflow();
    await capture("decide-correct-navigate");

    // #81 keyboard route still authorizes only a real original-text Range.
    const mark = page.getByRole("button", { name: "Marcar dato no detectado" });
    await mark.focus();
    await page
      .getByRole("group", { name: "Texto del documento con hallazgos" })
      .evaluate((group) => {
        const anchor = group.querySelector('[data-source-start="0"]');
        if (!anchor?.firstChild) throw new Error("Missing synthetic source anchor");
        const range = document.createRange();
        range.setStart(anchor.firstChild, 0);
        range.setEnd(anchor.firstChild, 7);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
      });
    await mark.press("f");
    await expect(page.getByLabel("Tipo de dato")).toBeFocused();
    await page.getByLabel("Tipo de dato").fill("CONTEXTO SINTÉTICO");
    await page.getByRole("button", { name: "Añadir dato marcado" }).click();
    await expect(page.getByText("Dato añadido. Pendiente de revisar")).toBeVisible();
    await page.getByRole("button", { name: "Revisar dato marcado" }).click();
    await expect(inspector).toBeFocused();
    await expect(currentOriginal).toHaveText("Informe");
    await expect(decision).toHaveText("Pendiente");
    await expect(accept).toBeDisabled();
    await noOverflow();

    // Real below-threshold candidate, not a runtime patch or numeric inference.
    await page.goto("/");
    await page
      .getByRole("textbox", { name: "Pegar texto" })
      .fill("La paciente acudió ayer. Fisioterapeuta Nélida Otxoa realizó la sesión.");
    await page.getByRole("button", { name: "Crear trabajo" }).click();
    await openDetailedReview(page);
    await expect(progress).toContainText("Baja confianza: 1");
    // Reveal the decision controls through the real selection route; on mobile
    // the Hallazgos tab already shows the inspector beside the findings list.
    await page
      .getByRole("list", { name: "Hallazgos", exact: true })
      .getByRole("button")
      .first()
      .click();
    await accept.scrollIntoViewIfNeeded();
    await expect(decision).toHaveText("Pendiente");
    await expect(accept).toBeInViewport();
    await noOverflow();
    await capture("low-confidence-explicit-decision");
  });
}

/**
 * CORA-91-F1 S1, reconciled to the approved D026 text composition
 * (D026_C1_DISENO_TEXTO.md, GO visual Sil 25/11; browser evidence
 * D026_C1B_BROWSER_FINAL.log). The D025 single-text witness premised three
 * direct grid children reordered by breakpoint (`paneOrder`); D026 replaces
 * that composition with the categories aside + document/inspector main column
 * and the mobile Documento/Hallazgos tabs, so the witnessed invariant becomes:
 * the real DOM source order, the spatial column order and the sequential Tab
 * order are ONE coherent authority, the mobile route reveals exactly one pane
 * at a time with no hidden Tab stops, and unsaved drafts plus focus survive
 * the live breakpoint crossings without any DOM reorder.
 */
test("CORA-91-F1 DOM and Tab order tracks visual Review panes", async ({ page }) => {
  test.setTimeout(90000); // Two real breakpoint crossings and full keyboard walks; no assertion timeout changes.
  const grid = () => page.getByRole("region", { name: "Espacio de revisión" });
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  const currentOriginal = inspector.locator('dt:text-is("Original") + dd');
  const currentDecision = inspector.locator('dt:text-is("Decisión actual") + dd');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(buildHighVolumeText());
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await openDetailedReview(page);
  await expect(
    page.getByRole("list", { name: "Hallazgos", exact: true }).getByRole("button")
  ).toHaveCount(24);

  // Exactly one instance of each pane; never a hidden duplicate.
  await expect(grid()).toHaveCount(1);
  await expect(page.locator(".sx-review-document")).toHaveCount(1);
  await expect(page.locator(".sx-review-findings")).toHaveCount(1);
  await expect(page.locator(".sx-review-inspector")).toHaveCount(1);

  // D026 desktop (1440): the categories/findings aside is the first column,
  // the document precedes the inspector inside the main column (fixed
  // placement in sophilux-v1.css). DOM source order and sequential Tab
  // entrance order must agree with that spatial order.
  const desktopDom = await gridZoneOrder(grid());
  const desktopTab = await tabZoneEntranceOrder(page);
  console.log(`CORA-91-F1 d026 1440 DOM=${desktopDom.join(",")} TAB=${desktopTab.join(",")}`);
  expect(desktopDom).toEqual(["findings", "document", "inspector"]);
  expect(desktopTab).toEqual(["findings", "document", "inspector"]);

  // Selected finding, real decision and visible focus survive the Tab walk.
  await expect(currentOriginal).toHaveText("12345670A");
  await expect(currentDecision).toHaveText("Pendiente");
  expect(
    await page.evaluate(() => {
      const active = document.activeElement;
      return active instanceof HTMLElement && active.closest(".sx-review-grid") !== null;
    })
  ).toBe(true);

  // Populated UNSAVED replacement draft, replacement field focused, then a live
  // crossing of the single-Review breakpoint (1440 → 375). D026 moves nothing
  // in the DOM: the mobile route switches visibility through the approved
  // Documento/Hallazgos tabs, so the draft and the focus must survive as-is.
  const replacement = page.getByLabel("Sustitución");
  await replacement.fill("BORRADOR SIN GUARDAR");
  await replacement.focus();
  const focusBefore = await activeDescriptor(page);
  await page.setViewportSize({ width: 375, height: 800 });
  // WebKit publishes the matchMedia change asynchronously after a real viewport
  // resize: wait for the same converged mobile route asserted below.
  await expect
    .poll(async () => page.getByRole("group", { name: "Vista móvil de revisión" }).isVisible(), {
      timeout: 10_000,
    })
    .toBe(true);
  const focusAfter = await activeDescriptor(page);
  const draftAfter = await replacement.inputValue();
  console.log(
    `CORA-91-F1 resize 1440->375 focusBefore=${focusBefore} focusAfter=${focusAfter} draft="${draftAfter}"`
  );

  // D026 mobile (375): exactly one pane of the grid is revealed at a time and
  // the hidden pane contributes NO sequential-Tab stops.
  const layout = page.locator(".sx-v3-review-layout");
  const documentPane = page.locator(".sx-review-document");
  const findingsPane = page.locator(".sx-review-findings");
  const inspectorPane = page.locator(".sx-review-inspector");
  const stackedDom = await gridZoneOrder(grid());
  console.log(`CORA-91-F1 d026 375 DOM=${stackedDom.join(",")}`);
  expect(stackedDom).toEqual(["findings", "document", "inspector"]);
  await expect(layout).toHaveAttribute("data-mobile-view", /document|findings/);
  const view = await layout.getAttribute("data-mobile-view");
  // D026 mobile composition (sophilux-v1.css): the inspector is always part of
  // the revealed route; the Hallazgos tab hides the document (and the preview)
  // beside the findings list, the Documento tab hides the findings aside.
  if (view === "document") {
    await expect(documentPane).toBeVisible();
    await expect(inspectorPane).toBeVisible();
    await expect(findingsPane).toBeHidden();
    const seen = await tabZoneEntranceOrder(page, { stopAfter: 99, limit: 60 });
    console.log(`CORA-91-F1 d026 375 TAB=${seen.join(",")}`);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).toEqual(["document", "inspector"]);
  } else {
    await expect(findingsPane).toBeVisible();
    await expect(inspectorPane).toBeVisible();
    await expect(documentPane).toBeHidden();
    const seen = await tabZoneEntranceOrder(page, { stopAfter: 99, limit: 60 });
    console.log(`CORA-91-F1 d026 375 TAB=${seen.join(",")}`);
    expect(seen).toEqual(["findings", "inspector"]);
  }

  // Draft, selection and decision all stay authoritative after the crossing.
  expect(draftAfter).toBe("BORRADOR SIN GUARDAR");
  expect(focusAfter).toBe(focusBefore);
  await expect(currentOriginal).toHaveText("12345670A");
  await expect(currentDecision).toHaveText("Pendiente");
  await expect(documentPane).toHaveCount(1);
  await expect(findingsPane).toHaveCount(1);
  await expect(inspectorPane).toHaveCount(1);

  // The approved mobile route: the Documento/Hallazgos tab pair reveals the
  // opposite pane and still leaves no hidden Tab stops.
  const tabs = page.getByRole("group", { name: "Vista móvil de revisión" });
  const findingsTab = tabs.getByRole("button", { name: /Hallazgos/ });
  const documentTab = tabs.getByRole("button", { name: "Documento" });
  await findingsTab.click();
  await expect(findingsPane).toBeVisible();
  await expect(documentPane).toBeHidden();
  await expect(inspectorPane).toBeVisible();
  expect(await tabZoneEntranceOrder(page, { stopAfter: 99, limit: 60 })).toEqual([
    "findings",
    "inspector",
  ]);
  await documentTab.click();
  await expect(documentPane).toBeVisible();
  await expect(findingsPane).toBeHidden();

  // REVERSE live crossing 375 → 1440 with the SAME populated UNSAVED draft
  // and the replacement field focused: the desktop composition returns with
  // the draft, the focus and the coherent zone order intact.
  await replacement.focus();
  const reverseDraftBefore = await replacement.inputValue();
  const reverseFocusBefore = await activeDescriptor(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  // WebKit publishes the matchMedia change asynchronously after a real viewport
  // resize: wait for the desktop columns to come back before reading the DOM.
  await expect.poll(async () => replacement.isVisible(), { timeout: 10_000 }).toBe(true);
  const reverseFocusAfter = await activeDescriptor(page);
  const reverseDraftAfter = await replacement.inputValue();
  console.log(
    `CORA-91-F1 resize 375->1440 focusBefore=${reverseFocusBefore} focusAfter=${reverseFocusAfter} draft="${reverseDraftAfter}"`
  );

  const reverseDom = await gridZoneOrder(grid());
  const reverseTab = await tabZoneEntranceOrder(page);
  console.log(
    `CORA-91-F1 d026 1440 (reverse) DOM=${reverseDom.join(",")} TAB=${reverseTab.join(",")}`
  );
  expect(reverseDom).toEqual(["findings", "document", "inspector"]);
  expect(reverseTab).toEqual(["findings", "document", "inspector"]);

  expect(reverseDraftBefore).toBe("BORRADOR SIN GUARDAR");
  expect(reverseDraftAfter).toBe("BORRADOR SIN GUARDAR");
  expect(reverseFocusAfter).toBe(reverseFocusBefore);
  await expect(currentOriginal).toHaveText("12345670A");
  await expect(currentDecision).toHaveText("Pendiente");
  await expect(documentPane).toHaveCount(1);
  await expect(findingsPane).toHaveCount(1);
  await expect(inspectorPane).toHaveCount(1);
});
