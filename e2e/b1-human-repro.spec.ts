import { test, expect } from "./harness/fixtures";
import { buildHighVolumeText } from "./harness/flows";
test("B1 human path: direct complete then patient acceptance", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(buildHighVolumeText());
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
  const category = page.getByRole("region", { name: "Categorías detectadas" });
  const treatment = page.getByRole("region", { name: "Tratamientos por categoría" });
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  const direct = category.getByRole("button", { name: /Contacto y documentos/ });
  const patient = category.getByRole("button", { name: /Identidad de paciente/ });
  await expect(direct).toContainText("18/18 pendientes");
  await expect(patient).toContainText("6/6 pendientes");
  const boxes = treatment.getByRole("checkbox");
  await expect(boxes).toHaveCount(18);
  for (let i = 0; i < 18; i++) await boxes.nth(i).check();
  await treatment.getByRole("button", { name: "Revisar selección", exact: true }).click();
  await treatment.getByRole("button", { name: "Confirmar 18 eliminaciones", exact: true }).click();
  await expect(direct).toContainText("0/18 pendientes");
  await expect(patient).toHaveAttribute("aria-pressed", "true");
  await expect(boxes).toHaveCount(6);
  await expect(boxes.first()).toBeEnabled();
  await boxes.first().check();
  await expect(boxes.first()).toBeChecked();
  await boxes.first().uncheck();
  for (let i = 5; i >= 0; i--) {
    await inspector.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
    await expect(patient).toContainText(i + "/6 pendientes");
    await expect(direct).toContainText("0/18 pendientes");
    console.log("identity pending", i);
  }
  await expect(page.getByRole("status", { name: "Revisión completada" })).toBeVisible();
  await page.getByRole("button", { name: "Comprobación de privacidad", exact: true }).click();
  await expect(page.getByText("Preparado", { exact: true })).toBeVisible();
});
