/**
 * REC-12 R11 UX-012: real Chromium touch emulation, not mouse click inferred
 * from a narrow viewport. Synthetic content; same V4 and privacy net fixture.
 */
import { expect, test } from "./harness/fixtures";

test.use({ hasTouch: true, viewport: { width: 375, height: 800 } });

test("touch-only task starts, selects, decides and returns feedback in review", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Pegar texto" })
    .fill("Prueba sintética: DNI 12345678A. Teléfono 600-123-456.");
  await page.getByRole("button", { name: "Crear trabajo" }).tap();
  await page
    .getByRole("group", { name: "Vista móvil de revisión" })
    .getByRole("button", { name: /Hallazgos/ })
    .tap();
  await page.getByText("Revisión detallada · C1", { exact: true }).tap();
  const findings = page.getByRole("list", { name: "Hallazgos", exact: true });
  await expect(findings).toBeVisible();
  const progress = page.getByRole("status", { name: "Progreso de la revisión" });
  await expect(progress).toContainText("Pendientes:");
  await findings.getByRole("button", { name: /12345678A/ }).tap();
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  await expect(inspector).toBeVisible();
  const accept = inspector.getByRole("button", { name: "Aceptar propuesta", exact: true });
  await expect(accept).toBeEnabled();
  await accept.tap();
  await page
    .getByRole("group", { name: "Vista móvil de revisión" })
    .getByRole("button", { name: /Hallazgos/ })
    .tap();
  await expect(progress).toContainText("Decididos: 1");
  await findings.getByRole("button", { name: /12345678A/ }).tap();
  await expect(inspector).toContainText("Aceptada");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("one rapid repeated gesture never accepts the next finding", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(
    "Prueba sintética: DNI 12345678A. Teléfono 600-123-456. Correo demo@example.invalid."
  );
  await page.getByRole("button", { name: "Crear trabajo" }).tap();
  const tabs = page.getByRole("group", { name: "Vista móvil de revisión" });
  await tabs.getByRole("button", { name: /Hallazgos/ }).tap();
  await page.getByText("Revisión detallada · C1", { exact: true }).tap();
  const findings = page.getByRole("list", { name: "Hallazgos", exact: true });
  const progress = page.getByRole("status", { name: "Progreso de la revisión" });
  await expect(progress).toContainText("Decididos: 0");
  await findings.getByRole("button", { name: /12345678A/ }).tap();
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  const accept = inspector.getByRole("button", { name: "Aceptar propuesta", exact: true });
  await accept.scrollIntoViewIfNeeded();
  const bounds = await accept.boundingBox();
  if (!bounds) throw Error("Missing visible decision control");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  // Real Chromium input events, never synthetic event.detail.
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  await tabs.getByRole("button", { name: /Hallazgos/ }).tap();
  await expect(progress).toContainText("Decididos: 1");
  await findings.getByRole("button", { name: /12345678A/ }).tap();
  await expect(inspector).toContainText("Aceptada");
  await tabs.getByRole("button", { name: /Hallazgos/ }).tap();
  await findings.getByRole("button", { name: /600-123-456/ }).tap();
  await expect(inspector).toContainText("Pendiente");
  await accept.tap();
  await tabs.getByRole("button", { name: /Hallazgos/ }).tap();
  await expect(progress).toContainText("Decididos: 2");
});
