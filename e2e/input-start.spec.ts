/**
 * REC-08 direct human input start browser oracle (issue #80).
 *
 * Rendered product witness for the changed input surface in the real
 * application: Spanish examples that fill the draft without creating a Job,
 * the Pegar convenience with its Ctrl+V fallback, drag/drop + selection
 * entry, quiet routing (no permanent JobKind mapping, no pipeline override)
 * and the Spanish intended-use wording. Verified at desktop and narrow/mobile
 * widths with the shared no-overflow oracle. All content is synthetic/no-PHI.
 *
 * The auto no-network fixture from ./harness/fixtures applies to every test.
 */
import * as fs from "node:fs";
import * as path from "node:path";

import type { Page } from "@playwright/test";

import { expect, test } from "./harness/fixtures";
import { selectFiles as selectFilesThroughPicker } from "./harness/flows";
import { assertNoHorizontalOverflow } from "./harness/viewport";

function ejemploTexto(file: string): string {
  const payload = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "..", "ejemplos", file), "utf8")
  ) as { texto: string };
  return payload.texto;
}

const EJEMPLO_URGENCIAS = ejemploTexto("01-consulta-urgencias.json");
// Accepted captures are replaced only when explicitly requested by the operator.
const EVIDENCE_DIR = process.env.SX_EVIDENCE_DIR ?? "test-results/evidence";

async function selectFiles(page: Page, files: Parameters<typeof selectFilesThroughPicker>[1]) {
  await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();
  await selectFilesThroughPicker(page, files);
}

/**
 * CORA-91-U1-V01: the synthetic-examples/clipboard help is a secondary
 * closed-by-default disclosure. Expand it before touching the example pills.
 */
async function expandExampleHelp(page: Page): Promise<void> {
  const summary = page.getByText("Ver ejemplos de uso", { exact: true });
  await expect(summary).toBeVisible();
  await summary.click();
  await expect(page.locator("details.sx-intake-extras")).toHaveAttribute("open", "");
}

test("examples fill the pasted-text draft without creating a job", async ({ page }) => {
  await page.goto("/");
  await expandExampleHelp(page);

  const example = page.getByRole("button", { name: "Ejemplo: consulta de urgencias" });
  await expect(example).toBeVisible();
  await expect(example).toBeEnabled();
  await example.click();

  await expect(page.getByRole("textbox", { name: "Pegar texto" })).toHaveValue(EJEMPLO_URGENCIAS);
  // Choosing an example is draft-only: no Job, and the quiet shell (#84)
  // offers no task action while no job exists.
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "Aún no hay trabajo"
  );
  await expect(page.getByRole("button", { name: "Iniciar revisión" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Comprobación de privacidad" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ver resultado" })).toHaveCount(0);
});

test("examples are keyboard-operable", async ({ page }) => {
  await page.goto("/");
  await expandExampleHelp(page);

  const example = page.getByRole("button", { name: "Ejemplo: informe quirúrgico" });
  await example.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Pegar texto" })).not.toHaveValue("");
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "Aún no hay trabajo"
  );
});

test("Pegar without clipboard permission shows the Spanish Ctrl+V fallback and creates no job", async ({
  page,
}) => {
  await page.goto("/");

  const pegar = page.getByRole("button", { name: "Pegar desde el portapapeles" });
  await expect(pegar).toBeVisible();
  await pegar.click();

  const alert = page.getByRole("alert");
  await expect(alert).toContainText(/portapapeles/);
  await expect(alert).toContainText(/Ctrl\+V/);
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "Aún no hay trabajo"
  );
});

/**
 * CORA-80-01 production-build witness: a controllable pending
 * `navigator.clipboard.readText()` resolved LATE must never overwrite a newer
 * user draft. This is the exact adversary Cora reproduced in the shipped
 * bytes, run here against `vite preview` of the production build.
 */
test("a late clipboard read cannot overwrite a newer typed draft (CORA-80-01)", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const controller = window as unknown as { __resolveClipboardRead?: (text: string) => void };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: () =>
          new Promise<string>((resolve) => {
            controller.__resolveClipboardRead = resolve;
          }),
      },
    });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Pegar desde el portapapeles" }).click();

  const textarea = page.getByRole("textbox", { name: "Pegar texto" });
  await textarea.fill("TEXTO NUEVO ESCRITO POR EL USUARIO");

  await page.evaluate(() => {
    (
      window as unknown as { __resolveClipboardRead?: (text: string) => void }
    ).__resolveClipboardRead?.("LECTURA ANTIGUA DEL PORTAPAPELES");
  });

  // The newer user text survives the stale response and no Job appears.
  await expect(textarea).toHaveValue("TEXTO NUEVO ESCRITO POR EL USUARIO");
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "Aún no hay trabajo"
  );
});

/**
 * CORA-80-03 production-build witness: a newer canonical picker selection made
 * while `navigator.clipboard.readText()` is pending invalidates the older
 * clipboard result. When the stale read resolves, the textarea stays empty,
 * the staged TXT survives unchanged, and Crear trabajo yields a normal
 * Document job with no false mixed-input refusal.
 */
test("a stale clipboard read cannot overwrite a newer picker file selection (CORA-80-03)", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const controller = window as unknown as { __resolveClipboardRead?: (text: string) => void };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: () =>
          new Promise<string>((resolve) => {
            controller.__resolveClipboardRead = resolve;
          }),
      },
    });
  });

  await page.goto("/");
  const pegar = page.getByRole("button", { name: "Pegar desde el portapapeles" });
  await pegar.click();

  await selectFiles(page, {
    name: "sintetico.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("NOTA SINTÉTICA"),
  });
  await expect(page.getByText("1 archivo seleccionado")).toBeVisible();
  await page.getByRole("button", { name: "Texto clínico", exact: true }).click();
  const textarea = page.getByRole("textbox", { name: "Pegar texto" });
  await expect(textarea).toBeVisible();
  await expect(textarea).toHaveValue("");

  await page.evaluate(() => {
    (
      window as unknown as { __resolveClipboardRead?: (text: string) => void }
    ).__resolveClipboardRead?.("RESPUESTA ANTIGUA DEL PORTAPAPELES");
  });

  // Wait until the pending read has settled before asserting the outcome.
  await expect(pegar).toHaveAttribute("aria-busy", "false");
  await expect(textarea).toHaveValue("");
  await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();
  const items = page.getByRole("list", { name: "Archivos seleccionados" }).getByRole("listitem");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("sintetico.txt");

  await page.getByRole("button", { name: "Crear trabajo" }).click();
  // Issue #84 correction (spec F, closed at e34d931): the internal job kind is
  // not permanent banner chrome; the created job's NAME is the persistent
  // header fact (the same reconciliation flows.createDocumentJob applies).
  // Pre-existing stale consumer reconciled during CORA-84-03 shell work: the
  // banner never renders "Document job" anymore (see the exact:true count-0
  // assertion below, which this test itself already makes at line ~243).
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "sintetico.txt"
  );
  await expect(page.getByText("Document job", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("file entry offers selection and drag/drop into the same process", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();

  const fileInput = page.getByLabel("Seleccionar archivos (TXT, PDF, DOCX, CSV, XLS, XLSX)");
  const picker = page.locator("label.sx-file-picker");
  const emptyState = page.getByText("Ningún archivo seleccionado", { exact: true });

  // Exactly ONE real native file control: it stays in the DOM (Tab-reachable,
  // label-driven, Playwright-selectable) but never paints the browser's own
  // "Choose Files / No file chosen" chrome.
  await expect(fileInput).toHaveCount(1);
  await expect(fileInput).not.toBeVisible();
  await expect(picker).toBeVisible();
  await expect(picker).toBeEnabled();
  await expect(emptyState).toBeVisible();
  await expect(
    page.getByText(/arrastra y suelta archivos aquí o selecciónalos desde tu equipo/i)
  ).toBeVisible();
  await expect(page.getByText("Choose Files")).toHaveCount(0);
  await expect(page.getByText("No file chosen")).toHaveCount(0);

  // The visible label is the real picker affordance: clicking it opens the
  // browser's file dialog for the SAME native input.
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), picker.click()]);
  expect(await (await chooser.element()).getAttribute("id")).toBe("select-files");

  // Native Tab reaches the hidden input and the focus is reflected visually on
  // the label (2px outline, 3px offset), never on invisible chrome.
  await page.getByRole("button", { name: "Archivos y tablas", exact: true }).focus();
  await expect(picker).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Tab");
  await expect(fileInput).toBeFocused();
  await expect(picker).toHaveCSS("outline-style", "solid");
  await expect(picker).toHaveCSS("outline-width", "2px");
  await expect(picker).toHaveCSS("outline-offset", "3px");

  // Selecting through the canonical helper keeps the count/list as the sole
  // visible state and removes the empty message.
  await selectFilesThroughPicker(page, [
    { name: "sintetico-a.txt", mimeType: "text/plain", buffer: Buffer.from("A") },
    { name: "sintetico-b.csv", mimeType: "text/csv", buffer: Buffer.from("a,b") },
  ]);
  await expect(emptyState).toHaveCount(0);
  await expect(page.getByText("2 archivos seleccionados")).toBeVisible();
  const items = page.getByRole("list", { name: "Archivos seleccionados" }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("sintetico-a.txt");
  await expect(items.nth(1)).toContainText("sintetico-b.csv");
});

/**
 * CORA-80-02 production-build witnesses: a real drop event carrying ZERO files
 * (a dropped text payload) must not clear/ replace/reorder an existing staged
 * selection, while a genuine non-empty file drop still stages the exact files
 * in order on the canonical selection path.
 */
async function dispatchDropWithNoFiles(page: Page): Promise<void> {
  await page.evaluate(() => {
    const heading = Array.from(document.querySelectorAll("h3")).find(
      (candidate) => candidate.textContent === "Elegir archivos"
    );
    const section = heading?.closest("section");
    if (!section) throw new Error("files card section not found");
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "texto arrastrado sin archivos");
    section.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  });
}

test("a drop carrying zero files preserves the staged selection (CORA-80-02)", async ({ page }) => {
  await page.goto("/");
  await selectFiles(page, {
    name: "sintetico.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("contenido sintético"),
  });
  await expect(page.getByText("1 archivo seleccionado")).toBeVisible();

  await dispatchDropWithNoFiles(page);

  await expect(page.getByText("1 archivo seleccionado")).toBeVisible();
  const items = page.getByRole("list", { name: "Archivos seleccionados" }).getByRole("listitem");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("sintetico.txt");
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "Aún no hay trabajo"
  );
});

test("a real non-empty file drop stages the exact files in order (CORA-80-02)", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();
  await page.evaluate(() => {
    const heading = Array.from(document.querySelectorAll("h3")).find(
      (candidate) => candidate.textContent === "Elegir archivos"
    );
    const section = heading?.closest("section");
    if (!section) throw new Error("files card section not found");
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["b"], "doc-b.txt", { type: "text/plain" }));
    dataTransfer.items.add(new File(["a"], "doc-a.txt", { type: "text/plain" }));
    section.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  });

  const items = page.getByRole("list", { name: "Archivos seleccionados" }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("doc-b.txt");
  await expect(items.nth(1)).toContainText("doc-a.txt");
  await expect(page.getByText("2 archivos seleccionados")).toBeVisible();
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "Aún no hay trabajo"
  );
});

test("ordinary start is quiet about internal routing and exposes no pipeline override", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.getByText("How the job type is chosen")).toHaveCount(0);
  await expect(page.getByText("Text job", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Document job", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Document batch", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Structured job", { exact: true })).toHaveCount(0);
  // No generic pipeline selector or alternate routing state on the start.
  await expect(page.locator("#main-content").getByRole("radiogroup")).toHaveCount(0);
  await expect(page.locator("#main-content").getByRole("combobox")).toHaveCount(0);
  await expect(page.locator("#main-content").getByText(/pipeline/i)).toHaveCount(0);
  // Concise format help and Spanish intended-use wording remain.
  await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();
  await expect(page.getByText("TXT, PDF, DOCX, CSV, XLS, XLSX", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Uso previsto" })).toHaveCount(0);
  await page.getByRole("button", { name: "Elegir política" }).click();
  const uso = page.getByRole("dialog", { name: /cómo utilizarás el resultado/i });
  await expect(uso.getByRole("radio")).toHaveCount(4);
  await expect(uso).toContainText(/nada sale de este dispositivo/i);
  await uso.getByRole("button", { name: "Cancelar" }).click();
});

for (const width of [375, 1280]) {
  test(`input start surface fits the viewport without horizontal overflow at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await assertNoHorizontalOverflow(page, `no-job input start @${width}px`);
    // The secondary help starts closed; expanding it never changes the surface.
    await expect(page.locator("details.sx-intake-extras")).not.toHaveAttribute("open", "");
    await expandExampleHelp(page);

    // With an example loaded and files staged the surface must still fit.
    await page.getByRole("button", { name: "Ejemplo: historia clínica" }).click();
    await assertNoHorizontalOverflow(page, `example-loaded input start @${width}px`);
  });
}

/**
 * REC-08 F2 (corrective): rendered witness that the primary add-information
 * task is visible AND reachable at narrow/mobile (375px) and desktop (1280px),
 * and that the intended-use/policy guidance does not visually outrank it
 * (HPD-12). DOM/visual order + visibility is the falsifiable proxy: every
 * primary control sits above the guidance regions in document flow.
 */
for (const width of [375, 1280]) {
  test(`primary add-information task is visible, reachable and ahead of guidance at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");

    const textarea = page.getByRole("textbox", { name: "Pegar texto" });
    const pegar = page.getByRole("button", { name: "Pegar desde el portapapeles" });
    const create = page.getByRole("button", { name: "Crear trabajo" });
    const examples = [
      page.getByRole("button", { name: "Ejemplo: consulta de urgencias" }),
      page.getByRole("button", { name: "Ejemplo: informe quirúrgico" }),
      page.getByRole("button", { name: "Ejemplo: historia clínica" }),
    ];
    await expandExampleHelp(page);

    // Visibility + operability of every primary add-information control.
    for (const control of [textarea, pegar, create, ...examples]) {
      await expect(control).toBeVisible();
      await expect(control).toBeEnabled();
    }

    // Reachability: each primary control can be brought into the viewport.
    for (const control of [textarea, pegar, create]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
    }

    await assertNoHorizontalOverflow(page, `primary add-information task @${width}px`);
    // Approved A-E: intended-use is a CLOSED contextual disclosure inside
    // the card after the textarea, while the GLOBAL policy region stays below
    // the create action. Both must remain reachable and informative.
    const privacyPolicy = page.getByRole("region", { name: "Privacidad y responsabilidad de uso" });
    await expect(privacyPolicy).toBeVisible();
    await expect(page.getByRole("region", { name: "Uso previsto" })).toHaveCount(0);
    const createBox = await create.boundingBox();
    const privacyPolicyBox = await privacyPolicy.boundingBox();
    expect(createBox).not.toBeNull();
    expect(privacyPolicyBox).not.toBeNull();
    expect(createBox!.y).toBeLessThan(privacyPolicyBox!.y);
    await page.getByRole("button", { name: "Elegir política" }).click();
    const dialog = page.getByRole("dialog", { name: /cómo utilizarás el resultado/i });
    await expect(dialog).toContainText("No concede aprobación de investigación.");
    await dialog.getByRole("button", { name: "Cancelar" }).click();

    await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();
    const fileSelect = page.getByLabel("Seleccionar archivos (TXT, PDF, DOCX, CSV, XLS, XLSX)");
    await expect(fileSelect).toHaveCount(1);
    await expect(page.locator("label.sx-file-picker")).toBeVisible();
    await expect(textarea).toHaveCount(0);
    await expect(create).toHaveCount(1);
    await assertNoHorizontalOverflow(page, `files mode @${width}px`);
  });
}

/**
 * CORA-91-U1-V01 focused witness: the synthetic-examples/clipboard help is a
 * secondary native disclosure that is closed by default, never hides the
 * primary task controls, opens/closes with the keyboard and never touches the
 * draft or creates a Job.
 */
test("secondary examples help is closed by default and never affects the draft or the job", async ({
  page,
}) => {
  await page.goto("/");

  const summary = page.getByText("Ver ejemplos de uso", { exact: true });
  const extras = page.locator("details.sx-intake-extras");
  const textarea = page.getByRole("textbox", { name: "Pegar texto" });
  const pegar = page.getByRole("button", { name: "Pegar desde el portapapeles" });
  const create = page.getByRole("button", { name: "Crear trabajo" });

  // Closed initially, while every primary add-information control stays
  // visible and enabled.
  await expect(extras).not.toHaveAttribute("open", "");
  for (const control of [textarea, pegar, create]) {
    await expect(control).toBeVisible();
    await expect(control).toBeEnabled();
  }

  // The summary opens with the keyboard (Enter), revealing the examples.
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(extras).toHaveAttribute("open", "");
  const example = page.getByRole("button", { name: "Ejemplo: consulta de urgencias" });
  await expect(example).toBeVisible();
  await expect(example).toBeEnabled();
  await example.click();
  await expect(textarea).toHaveValue(EJEMPLO_URGENCIAS);
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "Aún no hay trabajo"
  );

  await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();
  await expect(textarea).toHaveCount(0);
  await expect(
    page.getByLabel("Seleccionar archivos (TXT, PDF, DOCX, CSV, XLS, XLSX)")
  ).toHaveCount(1);
  await expect(page.locator("label.sx-file-picker")).toBeVisible();
  await page.getByRole("button", { name: "Texto clínico", exact: true }).click();

  // Closing the disclosure never erases the draft, and open/close creates no
  // Job and offers no task navigation while no job exists.
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(extras).toHaveAttribute("open", "");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(extras).not.toHaveAttribute("open", "");
  await expect(textarea).toHaveValue(EJEMPLO_URGENCIAS);
  await expect(textarea).toBeVisible();
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "Aún no hay trabajo"
  );
  await expect(page.getByRole("button", { name: "Iniciar revisión" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ver resultado" })).toHaveCount(0);
});

test("captures the accepted file-mode and mobile input witnesses", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Arrastra un documento o una tabla" })
  ).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, "entrada-u1-files-1440.png") });

  await page.setViewportSize({ width: 375, height: 800 });
  await page.reload();
  const textarea = page.getByRole("textbox", { name: "Pegar texto" });
  const create = page.getByRole("button", { name: "Crear trabajo" });
  const metric = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  const fieldBox = await textarea.boundingBox();
  const createBox = await create.boundingBox();
  console.log(
    `Entrada mobile DOM width ${metric.scroll}/${metric.viewport}; CTA y=${createBox?.y}`
  );
  await expect(textarea).toBeVisible();
  await expect(create).toBeVisible();
  expect(fieldBox?.y).toBeLessThan(600);
  expect(createBox!.y + createBox!.height).toBeLessThanOrEqual(800);
  expect(metric.scroll).toBeLessThanOrEqual(375);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, "entrada-u1-empty-375.png") });
});

/**
 * Entrada A-E: real rendered proof at the four accepted states. The browser
 * visits the real built product, with the existing no-network fixture.
 * Approved mock screenshots are references, never substituted for runtime.
 */
test("Entrada A-E card and disclosure preserve real responsive action hierarchy", async ({
  page,
}) => {
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: width === 375 ? 800 : 900 });
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 2, name: "Entrada de texto" })).toBeVisible();
    await expect(
      page.locator(".sx-v3-entry-main").getByRole("button", { name: "Crear trabajo" })
    ).toHaveCount(1);
    await expect(page.locator(".sx-card-foot-note")).toContainText("Texto o archivos, no ambos");
    await expect(page.locator("details.sx-intake-extras")).not.toHaveAttribute("open", "");
    await expect(page.getByRole("textbox", { name: "Pegar texto" })).toBeVisible();
    await assertNoHorizontalOverflow(page, `Entrada A-E text @${width}px`);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, `entrada-ae-texto-${width}.png`) });

    await page.getByRole("button", { name: "Archivos y tablas", exact: true }).click();
    await expect(page.locator("label.sx-file-picker")).toBeVisible();
    await expect(page.getByText("Ningún archivo seleccionado")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Pegar texto" })).toHaveCount(0);
    await assertNoHorizontalOverflow(page, `Entrada A-E files @${width}px`);
    if (width === 375) {
      // Independent DIA falsifier: no horizontal overflow is insufficient.
      // In empty Archivos the *entire* real CTA must fit 375x800 at scrollY=0,
      // just as it already does in Texto.
      const initialScroll = await page.evaluate(() => window.scrollY);
      expect(initialScroll).toBe(0);
      const fileCta = await page.getByRole("button", { name: "Crear trabajo" }).boundingBox();
      expect(fileCta).not.toBeNull();
      expect(fileCta!.y + fileCta!.height).toBeLessThanOrEqual(800);
    }
    await page.screenshot({ path: path.join(EVIDENCE_DIR, `entrada-ae-archivos-${width}.png`) });
  }
});

/**
 * CORA-91-F1 S2 focused witness: the sitebar session-help disclosure follows the
 * live "Política de privacidad" control in real sequential keyboard order at both
 * accepted widths, stays visually below it, remains natively operable and never
 * mutates the session. A real Job is created through the real
 * `Pegar texto` → `Crear trabajo` route so the policy combobox is enabled.
 */
test("CORA-91-F1 session help follows policy in keyboard focus order", async ({ page }) => {
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await page.getByRole("textbox", { name: "Pegar texto" }).fill(EJEMPLO_URGENCIAS);
    await page.getByRole("button", { name: "Crear trabajo" }).click();
    await expect(page.getByRole("region", { name: "Espacio de revisión" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
      "Texto pegado"
    );

    // F5: the existing real Review landing must retain the pre-Entrada shell
    // styles, including at 375px where Entrada uses compact mobile overrides.
    await expect(page.locator(".sophilux-shell")).toHaveAttribute("data-step", "review");
    await expect(page.locator("#main-content")).toHaveCSS("padding-top", "32px");
    await expect(page.locator(".sx-sitebar-row")).toHaveCSS(
      "padding-top",
      width === 375 ? "8px" : "14px"
    );
    await expect(page.locator(".sx-brand-name")).toHaveCSS(
      "font-size",
      width === 375 ? "20px" : "24px"
    );

    const banner = page.getByRole("region", { name: "Contexto del trabajo" });
    const policy = banner.getByRole("combobox", { name: /Política de privacidad/ });
    const help = page.locator("details.sx-session-help");
    const summary = help.locator("summary");

    // A real Job exists, so the live policy control is enabled.
    await expect(policy).toBeEnabled();
    await expect(summary).toHaveText("Ayuda sobre las acciones de sesión");

    // Real sequential Tab from the policy control reaches the native summary
    // (no programmatic focus of the summary, no custom tabIndex).
    await policy.focus();
    await page.keyboard.press("Tab");
    await expect(summary).toBeFocused();
    await expect(summary).toBeVisible();

    // The summary sits visually BELOW the policy control at both widths.
    const policyBox = await policy.boundingBox();
    const summaryBox = await summary.boundingBox();
    expect(policyBox).not.toBeNull();
    expect(summaryBox).not.toBeNull();
    expect(summaryBox!.y).toBeGreaterThan(policyBox!.y);

    // Native open/close keeps working and never mutates the session.
    const sessionFactBefore = await banner.innerText();
    await summary.press("Enter");
    await expect(help).toHaveAttribute("open", "");
    await summary.press("Enter");
    await expect(help).not.toHaveAttribute("open", "");
    expect(await banner.innerText()).toBe(sessionFactBefore);
  }
});

test("Astra A04 · policy footer stays visible at 320, 375 and 1440 with keyboard and expanded rules", async ({
  page,
}) => {
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    const trigger = page.getByRole("button", { name: "Elegir política" });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "¿Cómo utilizarás el resultado?" });
    const apply = dialog.getByRole("button", { name: "Usar esta política" });
    await expect(dialog.getByRole("radio", { name: "Estándar", exact: true })).toBeFocused();
    await expect(apply).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath(`A04-policy-${width}.png`) });
    await page.keyboard.press("ArrowRight");
    await expect(dialog.getByRole("radio", { name: "IA externa", exact: true })).toBeFocused();
    const rules = dialog.locator(".sx-policy-full-rules summary");
    await rules.focus();
    await page.keyboard.press("Enter");
    await expect(dialog.locator(".sx-policy-full-rules")).toHaveAttribute("open", "");
    await expect(
      dialog.getByText(/La conservación exacta de fechas asistenciales no está autorizada/).first()
    ).toBeVisible();
    await expect(apply).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
});
