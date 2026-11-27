import { test, expect } from "./harness/fixtures";
import { buildHighVolumeText } from "./harness/flows";

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 375, height: 800 },
]) {
  test(
    "B1 · Revisar lleva al inspector y conserva el borrador · " + viewport.width,
    async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/");
      await page.getByRole("textbox", { name: "Pegar texto" }).fill(buildHighVolumeText());
      await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
      const treatment = page.getByRole("region", { name: "Tratamientos por categoría" });
      const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
      if (viewport.width === 375) {
        await page.getByRole("button", { name: /^Hallazgos 24$/ }).click();
      }
      await treatment.getByRole("button", { name: "Revisar 12345670A", exact: true }).click();
      await expect(inspector).toBeFocused();
      await expect(inspector).toContainText("12345670A");
      await inspector.getByLabel("Sustitución", { exact: true }).fill("CODIGO-SINTETICO");
      await treatment.getByRole("button", { name: "Revisar 600-123-450", exact: true }).click();
      await expect(inspector).toContainText(/borrador sin guardar/);
      await expect(inspector.getByLabel("Sustitución", { exact: true })).toHaveValue(
        "CODIGO-SINTETICO"
      );
    }
  );
}

test("B1 · selección de identidades repetible, confirmación explícita y revisión parcial bloqueada", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.screenshot({ path: test.info().outputPath("entrada.png"), fullPage: true });
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(buildHighVolumeText());
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
  const treatment = page.getByRole("region", { name: "Tratamientos por categoría" });
  await page.getByRole("button", { name: /Identidad de paciente.*pendientes/ }).click();
  await expect(
    treatment.getByRole("list", { name: "Fragmentos de la categoría" }).getByRole("checkbox")
  ).toHaveCount(6);
  const rows = treatment
    .getByRole("list", { name: "Fragmentos de la categoría" })
    .getByRole("listitem");
  for (const index of [0, 1]) await rows.nth(index).getByRole("checkbox").check();
  await treatment.getByRole("button", { name: "Aceptar propuestas", exact: true }).click();
  const confirm = treatment.getByRole("group", { name: "Confirmar tratamientos seleccionados" });
  await expect(confirm).toContainText("2 fragmentos");
  await expect(confirm.getByRole("listitem")).toHaveCount(2);
  await page.screenshot({
    path: test.info().outputPath("seleccion-identidades.png"),
    fullPage: true,
  });
  await confirm.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(rows.nth(0).getByRole("checkbox")).toBeChecked();
  await treatment.getByRole("button", { name: "Aceptar propuestas", exact: true }).click();
  await confirm.getByRole("button", { name: "Confirmar 2 propuestas", exact: true }).click();
  await expect(rows.nth(0).getByRole("checkbox")).toBeDisabled();
  await expect(rows.nth(1).getByRole("checkbox")).toBeDisabled();
  await expect(rows.nth(2).getByRole("checkbox")).toBeEnabled();
  await rows.nth(2).getByRole("checkbox").check();
  await treatment.getByRole("button", { name: "Aceptar propuestas", exact: true }).click();
  await confirm.getByRole("button", { name: "Confirmar 1 propuestas", exact: true }).click();
  await expect(rows.nth(2).getByRole("checkbox")).toBeDisabled();
  await expect(rows.nth(3).getByRole("checkbox")).toBeEnabled();
  await rows
    .nth(3)
    .getByRole("button", { name: /Revisar/ })
    .click();
  await page.screenshot({ path: test.info().outputPath("inspector.png"), fullPage: true });
  await page.getByRole("button", { name: "Comprobación de privacidad", exact: true }).click();
  await expect(page.getByText("Necesita atención", { exact: true })).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("privacidad-pendiente.png"),
    fullPage: true,
  });
});
