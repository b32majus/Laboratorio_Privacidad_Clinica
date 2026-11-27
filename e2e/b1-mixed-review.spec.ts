import { test, expect } from "./harness/fixtures";
import { buildHighVolumeText } from "./harness/flows";
test("B1 mixed review: folded note, draft guard, partial categories and persisted decisions on return", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(buildHighVolumeText());
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
  const category = page.getByRole("region", { name: "Categorías detectadas" });
  const direct = category.getByRole("button", { name: /Contacto y documentos/ });
  const patient = category.getByRole("button", { name: /Identidad de paciente/ });
  const treatment = page.getByRole("region", { name: "Tratamientos por categoría" });
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  const note = inspector.locator("details.sx-inspector-note");
  await expect(note).not.toHaveAttribute("open", "");
  await note.locator("summary").click();
  await expect(note).toHaveAttribute("open", "");
  await note.getByLabel("Nota (opcional)").fill("Revisión sintética");
  await patient.click();
  await expect(inspector.getByRole("alert")).toContainText("Hay un borrador sin guardar");
  await expect(direct).toHaveAttribute("aria-pressed", "true");
  await inspector.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(direct).toContainText("17/18 pendientes");
  await expect(note).not.toHaveAttribute("open", "");
  await patient.click();
  await expect(patient).toHaveAttribute("aria-pressed", "true");
  const boxes = treatment
    .getByRole("list", { name: "Fragmentos de la categoría" })
    .getByRole("checkbox");
  await boxes.first().check();
  await expect(boxes.first()).toBeChecked();
  await boxes.first().uncheck();
  await inspector.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(patient).toContainText("5/6 pendientes");
  await expect(patient).toHaveAttribute("aria-pressed", "true");
  await expect(direct).toContainText("17/18 pendientes");
  await direct.click();
  await patient.click();
  await expect(patient).toContainText("5/6 pendientes");
  await expect(boxes.first()).toBeDisabled();
  await expect(boxes.nth(1)).toBeEnabled();
  await page.getByRole("button", { name: "Comprobación de privacidad", exact: true }).click();
  await expect(page.getByText("Necesita atención", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Volver a la revisión", exact: true }).click();
  await expect(patient).toContainText("5/6 pendientes");
  await expect(direct).toContainText("17/18 pendientes");
});
