import { test, expect } from "./harness/fixtures";
test("T3 · result directly, native history retains decisions, clear cannot restore", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("textbox", { name: "Pegar texto" })
    .fill("DNI 12345670A. Diagnóstico: asma.");
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  await inspector.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(page.getByRole("button", { name: "Ver resultado", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Comprobación de privacidad", exact: true })
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Copiar texto preparado", exact: true })
  ).toBeEnabled();
  await page.goBack();
  await expect(inspector).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("textbox", { name: "Texto original del trabajo" })).toHaveValue(
    "DNI 12345670A. Diagnóstico: asma."
  );
  await page.goForward();
  await expect(page.getByRole("status", { name: "Revisión completada" })).toBeVisible();
  await page.goForward();
  await expect(
    page.getByRole("button", { name: "Copiar texto preparado", exact: true })
  ).toBeEnabled();
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toMatch(
    /12345670A|asma|PAC_|sessionId|jobId/
  );
  await page.getByRole("button", { name: "Borrar sesión", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Pegar texto" })).toHaveValue("");
  await page.goBack();
  await expect(page.getByRole("textbox", { name: "Pegar texto" })).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Copiar texto preparado", exact: true })
  ).toHaveCount(0);
});
