import { expect, test } from "./harness/fixtures";
import { selectFiles } from "./harness/flows";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const csv = [
  "NHC,DNI,Edad,Sexo,Peso_Kg,Talla_Cm,Glucosa,Diagnostico,Tratamiento,Fecha_Visita,Fecha_Nacimiento,Centro,Medico,Telefono,Notas",
  "00012345,12345670A,52,M,72,165,105,Asma,Budesonida,2024-03-12,1972-01-10,Centro Norte,Dra. Ficticia Luna,600123456,Paciente Carmen Sánchez atendida el 12/03/2024.",
  "00012345,12345670A,52,M,73,165,101,Asma,Budesonida,2024-06-12,1972-01-10,Centro Norte,Dra. Ficticia Luna,600123456,Control de Carmen Sánchez el 20/03/2024.",
  "00067890,87654321B,41,F,65,168,98,Diabetes tipo 2,Metformina,2024-04-11,1983-02-20,Centro Sur,Dr. Ficticio Sol,611123456,Glucemia estable.",
].join("\n");
async function upload(page: Page, source: string) {
  await page.goto("/");
  await selectFiles(page, {
    name: "b2-synthetic.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(source),
  });
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
  await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");
}
async function openGroup(page: Page, name: string) {
  const group = page
    .locator("details.sx-d026-group")
    .filter({ has: page.getByText(name, { exact: true }) });
  if ((await group.getAttribute("open")) === null)
    await group.locator("summary.sx-d026-group-summary").click();
  await expect(group).toHaveAttribute("open", "");
  return group;
}

test("B2 · grouped choices, controlled clinical preservation, automatic cell navigation, canonical table", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await upload(page, csv);
  const fields = page.getByRole("region", { name: "Campos detectados" });
  await expect(fields.locator("details[open]")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("config-1440.png"), fullPage: true });
  const contacts = await openGroup(page, "Contacto y documentos");
  await expect(contacts.locator("summary")).toContainText("2 por confirmar");
  await contacts.screenshot({ path: test.info().outputPath("familia-abierta-1440.png") });
  for (const width of [375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(contacts).toHaveAttribute("open", "");
    await expect(contacts.getByLabel("Tratamiento DNI", { exact: true })).toBeVisible();
    await contacts.screenshot({ path: test.info().outputPath(`familia-abierta-${width}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await contacts.getByRole("button", { name: "Confirmar eliminar en 2 columnas" }).click();
  await expect(contacts.locator("summary")).toContainText("0 por confirmar");
  await expect(contacts.getByLabel("Tratamiento DNI", { exact: true })).toHaveValue("remove");
  await expect(contacts.getByLabel("Tratamiento Telefono", { exact: true })).toHaveValue("remove");
  const professionals = await openGroup(page, "Profesionales y centros");
  await professionals.getByRole("button", { name: "Confirmar seudonimizar en 2 columnas" }).click();
  await expect(professionals.locator("summary")).toContainText("0 por confirmar");
  const dates = await openGroup(page, "Edad y fechas");
  for (const [field, value] of [
    ["Edad", "age-band-10"],
    ["Fecha_Visita", "date-policy"],
    ["Fecha_Nacimiento", "remove"],
  ])
    await dates.getByLabel("Tratamiento " + field, { exact: true }).selectOption(value);
  const content = await openGroup(page, "Información clínica");
  await content
    .getByRole("button", { name: "Confirmar conservar tras comprobación local en 2 columnas" })
    .click();
  const text = await openGroup(page, "Texto libre");
  await text.getByLabel("Tratamiento Notas", { exact: true }).selectOption("process-as-text");
  const clinical = page.getByRole("region", { name: "Conservación clínica" });
  await expect(clinical).toContainText("4 variables compatibles");
  await clinical.getByRole("button", { name: "Seleccionar todas las compatibles" }).click();
  await clinical
    .getByRole("checkbox", { name: /Confirmo que las variables seleccionadas/ })
    .check();
  await clinical.getByRole("button", { name: "Confirmar conservación clínica" }).click();
  await page.getByRole("button", { name: "Continuar a la revisión", exact: true }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  const queue = page.getByRole("navigation", { name: "Celdas de texto libre" });
  await expect(queue.getByRole("button", { name: /Notas, fila 1/ })).toHaveAttribute(
    "aria-current",
    "true"
  );
  await queue.getByRole("checkbox", { name: "Solo celdas pendientes" }).check();
  await expect(queue.getByRole("button", { name: /Diagnostico, fila 1/ })).toHaveCount(0);
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  await inspector.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await inspector.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(queue.getByRole("button", { name: /Notas, fila 2/ })).toHaveAttribute(
    "aria-current",
    "true"
  );
  await inspector.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await inspector.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  await expect(queue).toContainText("No quedan celdas pendientes.");
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const preview = page.getByRole("region", { name: "Vista previa de la tabla preparada" });
  await expect(preview).toContainText("3 filas");
  await expect(preview).toContainText("PAC_001");
  await expect(preview).not.toContainText("00012345");
  await expect(preview).toContainText("Glucosa");
  await preview.getByRole("button", { name: "Columnas siguientes" }).click();
  await expect(preview).toContainText("Fecha relativa de la celda");
  const references = preview.getByRole("rowheader");
  await expect(references).toHaveText(["PAC_001Visita 1", "PAC_001Visita 2", "PAC_002Visita 1"]);
  await expect(preview.getByRole("columnheader", { name: /ID_ESTUDIO/ })).toHaveCount(1);
  await expect(preview).not.toContainText("00012345");
  await expect(preview).not.toContainText("Carmen Sánchez");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" }).click(),
  ]);
  const safe = readFileSync((await download.path())!, "utf8");
  expect(safe).toContain("PAC_001,1");
  expect(safe).toContain("PAC_001,2");
  expect(safe).toContain("PAC_002,1");
  expect(safe).toContain("Fecha relativa de la celda");
  expect(safe).not.toMatch(/00012345|12345670A|Carmen Sánchez|600123456/);
  await page.screenshot({ path: test.info().outputPath("resultado-1440.png"), fullPage: true });
  await page.setViewportSize({ width: 375, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  const scroll = preview.getByRole("region", { name: "Tabla desplazable" });
  await scroll.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  expect(await scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  const pinned = await references.first().boundingBox();
  const container = await scroll.boundingBox();
  expect(Math.abs(pinned!.x - container!.x)).toBeLessThan(3);
  await preview.getByRole("button", { name: "Columnas anteriores" }).click();
  await expect(references).toHaveText(["PAC_001Visita 1", "PAC_001Visita 2", "PAC_002Visita 1"]);
  await page.screenshot({ path: test.info().outputPath("resultado-375.png"), fullPage: true });
});

test("B2 · identity conflict is visible at source and cannot authorize result", async ({
  page,
}) => {
  await page.goto("/");
  await selectFiles(page, path.resolve(__dirname, "fixtures/rcc/o03-conflict.csv"));
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
  await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");
  const identity = page.getByRole("region", { name: "Autoridad de identificación del paciente" });
  await expect(identity.getByRole("alert")).toContainText("Conflicto de identidad");
  await expect(identity).not.toContainText("2 filas vinculadas");
  await expect(page.getByRole("button", { name: "Ver resultado", exact: true })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("conflicto.png"), fullPage: true });
});

test("B2 · preserve clinical service and birth year in canonical downloads", async ({ page }) => {
  await upload(
    page,
    [
      "NHC,Servicio_Clinico,Fecha_Nacimiento",
      "00012345,Reumatología,1978-06-14",
      "00067890,Dermatología,21/11/1982",
      "00012345,Reumatología,1978-06-14",
    ].join("\n")
  );
  await page.getByLabel("Tratamiento Servicio_Clinico", { exact: true }).selectOption("keep");
  await page.getByLabel("Tratamiento Fecha_Nacimiento", { exact: true }).selectOption("birth-year");
  await expect(page.getByLabel("Tratamiento Fecha_Nacimiento", { exact: true })).toHaveValue(
    "birth-year"
  );
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const preview = page.getByRole("region", { name: "Vista previa de la tabla preparada" });
  await expect(preview).toContainText("Reumatología");
  await expect(preview).toContainText("1978");
  await expect(preview).not.toContainText("1978-06-14");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" }).click(),
  ]);
  const safe = readFileSync((await download.path())!, "utf8");
  expect(safe).toContain("PAC_001,1,Reumatología,1978");
  expect(safe).toContain("PAC_002,1,Dermatología,1982");
  expect(safe).toContain("PAC_001,2,Reumatología,1978");
  expect(safe).not.toMatch(/00012345|00067890|1978-06-14|21\/11\/1982/);
});

test("B2 · resolves uncertain and manually added columns in place without advanced navigation", async ({
  page,
}) => {
  await upload(
    page,
    [
      "NHC,Fecha,Campo_extra,Notas",
      "00012345,2024-03-12,42,Control de asma.",
      "00012345,2024-06-12,43,Sin disnea.",
    ].join("\n")
  );
  const fields = page.getByRole("region", { name: "Campos detectados" });
  const advanced = page.locator("details.sx-d026-advanced");
  await expect(advanced).not.toHaveAttribute("open", "");
  const uncertain = await openGroup(page, "Detecciones dudosas");
  const dateRow = uncertain
    .locator(".sx-d026-signal-row")
    .filter({ has: page.getByText("Fecha", { exact: true }) });
  await dateRow.getByText("Precisar variable", { exact: true }).click();
  await dateRow.getByLabel("Significado temporal Fecha", { exact: true }).selectOption("visit");
  await expect(dateRow).toContainText("Conservar mes y año");
  const notes = fields.getByLabel("Tratamiento Notas", { exact: true });
  await notes.selectOption("process-as-text");
  await expect(fields).toContainText("Se comprobarán las celdas al continuar");
  await notes.selectOption("remove");
  await expect(notes).toHaveValue("remove");
  await notes.selectOption("process-as-text");
  await expect(notes).toHaveValue("process-as-text");
  await notes.selectOption("remove");
  await page.getByRole("searchbox", { name: "Buscar otras columnas" }).fill("Campo_extra");
  await page.getByRole("button", { name: "Añadir Campo_extra" }).click();
  await fields.getByLabel("Tratamiento Campo_extra", { exact: true }).selectOption("remove");
  await expect(fields.getByLabel("Tratamiento Campo_extra", { exact: true })).toHaveValue("remove");
  await expect(advanced).not.toHaveAttribute("open", "");
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({ path: test.info().outputPath(`inline-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const preview = page.getByRole("region", { name: "Vista previa de la tabla preparada" });
  await expect(preview).toContainText("2024-03");
  await expect(preview).not.toContainText("Campo_extra");
  await expect(preview).not.toContainText("Notas");
  await expect(preview).not.toContainText("2024-03-12");
});

test("B2 · preserves existing visit sequence without sorting or overwriting it", async ({
  page,
}) => {
  await upload(page, ["NHC,Visita_Num", "00012345,3", "00012345,1", "00067890,2"].join("\n"));
  await page.getByRole("checkbox", { name: "Añadir columna Visita_Num" }).uncheck();
  const clinical = page.getByRole("region", { name: "Conservación clínica" });
  await clinical.getByRole("checkbox", { name: /Visita_Num/ }).check();
  await clinical
    .getByRole("checkbox", { name: /Confirmo que las variables seleccionadas/ })
    .check();
  await clinical.getByRole("button", { name: "Confirmar conservación clínica" }).click();
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" }).click(),
  ]);
  const out = readFileSync((await download.path())!, "utf8")
    .trim()
    .split(/\r?\n/);
  expect(out).toEqual(["ID_ESTUDIO,Visita_Num", "PAC_001,3", "PAC_001,1", "PAC_002,2"]);
});

test("B2 · realistic 32-column clinical table with one combined recommendation confirmation", async ({
  page,
}) => {
  const source = readFileSync(path.resolve(__dirname, "fixtures/b2-clinical-32.csv"), "utf8");
  await upload(page, source);
  const fields = page.getByRole("region", { name: "Campos detectados" });
  await expect(
    fields.getByRole("button", { name: "Aplicar propuestas recomendadas" })
  ).toBeVisible();
  const exactScope = fields.getByLabel("Datos que se conservarán exactos");
  for (const name of ["Edad", "Fecha_Visita", "Fecha_Alta"])
    await expect(exactScope.getByText(name, { exact: true })).toBeVisible();
  await expect(exactScope.getByText("Fecha_Nacimiento", { exact: true })).toHaveCount(0);
  await expect(
    fields.getByRole("button", {
      name: "Aplicar propuestas recomendadas y confirmar datos exactos indicados",
      exact: true,
    })
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("clinical-config-1440.png"),
    fullPage: true,
  });
  await fields.getByRole("button", { name: "Aplicar propuestas recomendadas" }).click();
  await expect(fields.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Tratamiento Edad", { exact: true })).toHaveValue("exact-age");
  await expect(page.getByLabel("Tratamiento Fecha_Alta", { exact: true })).toHaveValue(
    "exact-care-date"
  );
  await expect(page.getByLabel("Tratamiento Servicio", { exact: true })).toHaveValue("keep");
  for (const name of ["Planta", "Cama", "Codigo_Postal"])
    await expect(page.getByLabel("Tratamiento " + name, { exact: true })).toHaveValue("remove");
  await page.getByRole("button", { name: "Continuar a la revisión", exact: true }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" }).click(),
  ]);
  const output = readFileSync((await file.path())!, "utf8");
  for (const value of [
    "Asma",
    "Budesonida",
    "Metformina",
    "Penicilina",
    "200 mg",
    "Neumología",
    "Endocrinología",
    "120/80",
    "A+",
    "0-",
    "2024-03-12",
    "2024-03-14",
    "1972",
    "1983",
  ])
    expect(output).toContain(value);
  expect(output).not.toMatch(
    /SINT-P001|EP-SINT-001|12345678Z|600123456|example\.invalid|1972-01-10|Calle Ficticia/
  );
  const header = output.split(/\r?\n/)[0];
  for (const name of [
    "DNI",
    "Planta",
    "Cama",
    "Codigo_Postal",
    "Telefono",
    "Email_Contacto",
    "Direccion",
  ])
    expect(header.split(",")).not.toContain(name);
  await page.screenshot({
    path: test.info().outputPath("clinical-result-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 375, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("B2 · clinical recommendations do not silently preserve injected identifiers or malformed measurements", async ({
  page,
}) => {
  const source = readFileSync(
    path.resolve(__dirname, "fixtures/b2-clinical-32-adversarial.csv"),
    "utf8"
  );
  await upload(page, source);
  const fields = page.getByRole("region", { name: "Campos detectados" });
  const uncertain = await openGroup(page, "Detecciones dudosas");
  for (const name of ["Tension_Arterial", "Grupo_Sanguineo"]) {
    const choice = uncertain.getByLabel("Tratamiento " + name, { exact: true });
    await expect(choice.locator('option[value="keep"]')).toHaveCount(0);
    await choice.selectOption("remove");
  }
  await fields.getByRole("button", { name: "Aplicar propuestas recomendadas" }).click();
  await page.getByRole("button", { name: "Continuar a la revisión", exact: true }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  const queue = page.getByRole("navigation", { name: "Celdas de texto libre" });
  await expect(
    queue.getByRole("button", { name: /Diagnostico, fila 3.*Pendiente/i })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver resultado", exact: true })).toHaveCount(0);
  await queue.getByRole("button", { name: /Diagnostico, fila 3/ }).click();
  await page
    .getByRole("complementary", { name: "Inspector del hallazgo" })
    .getByRole("button", { name: "Aceptar propuesta", exact: true })
    .click();
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" }).click(),
  ]);
  const output = readFileSync((await file.path())!, "utf8");
  expect(output).toContain("Diabetes tipo 2");
  expect(output).not.toContain("Diabetes tipo 2. DNI");
  expect(output).not.toMatch(/87654321X|12345678Z|=A1|SINT-P001|EP-SINT-001/);
  expect(output.split(/\r?\n/)[0]).not.toMatch(/Tension_Arterial|Grupo_Sanguineo/);
});

test("Astra A01 · unresolved doubtful TA cannot authorize structured output", async ({ page }) => {
  const source = readFileSync(
    path.resolve(__dirname, "fixtures/b2-clinical-32-adversarial.csv"),
    "utf8"
  );
  await upload(page, source);
  const uncertain = await openGroup(page, "Detecciones dudosas");
  await uncertain.getByLabel("Tratamiento Grupo_Sanguineo", { exact: true }).selectOption("remove");
  await expect(uncertain.getByLabel("Tratamiento Tension_Arterial", { exact: true })).toHaveValue(
    ""
  );
  await page.getByRole("button", { name: /Aplicar propuestas recomendadas/ }).click();
  await expect(uncertain.locator("summary.sx-d026-group-summary")).toContainText("1 por confirmar");
  await expect(
    page.getByRole("status", { name: "Datos de la configuración estructurada" })
  ).toContainText("Columnas que requieren revisión: 1");
  await page.getByRole("button", { name: "Continuar a la revisión", exact: true }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  const queue = page.getByRole("navigation", { name: "Celdas de texto libre" });
  await queue.getByRole("button", { name: /Diagnostico, fila 3/ }).click();
  await page
    .getByRole("complementary", { name: "Inspector del hallazgo" })
    .getByRole("button", { name: "Aceptar propuesta", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Ver resultado", exact: true })).toHaveCount(0);
  await expect(
    page
      .getByText('Confirma un tratamiento compatible para la columna "Tension_Arterial".', {
        exact: true,
      })
      .first()
  ).toBeVisible();
});

test("Astra A03 · cancelling a change preserves receipts; applying retains compatible drafts only", async ({
  page,
}) => {
  const source = readFileSync(
    path.resolve(__dirname, "fixtures/b2-clinical-32-adversarial.csv"),
    "utf8"
  );
  await upload(page, source);
  await page.getByRole("button", { name: /Aplicar propuestas recomendadas/ }).click();
  const uncertain = await openGroup(page, "Detecciones dudosas");
  const blood = uncertain.getByLabel("Tratamiento Grupo_Sanguineo", { exact: true });
  const age = page.getByLabel("Tratamiento Edad", { exact: true });
  await expect(age).toHaveValue("exact-age");
  page.once("dialog", async (d) => {
    expect(d.message()).toContain("borrador");
    await d.dismiss();
  });
  await blood.selectOption("remove");
  await expect(blood).toHaveValue("");
  await expect(age).toHaveValue("exact-age");
  page.once("dialog", (d) => d.accept());
  await blood.selectOption("remove");
  await expect(blood).toHaveValue("remove");
  await expect(age).toHaveValue("");
  const draft = page.getByLabel("Elecciones anteriores pendientes de reconfirmar");
  for (const name of ["Edad", "Fecha_Visita", "Fecha_Alta", "Peso_Kg"])
    await expect(draft.getByText(name, { exact: true })).toBeVisible();
  await uncertain
    .getByLabel("Tratamiento Tension_Arterial", { exact: true })
    .selectOption("remove");
  await draft.getByRole("button", { name: "Reconfirmar las elecciones indicadas" }).click();
  await expect(draft).toHaveCount(0);
  await expect(age).toHaveValue("exact-age");
  await page.getByRole("button", { name: "Continuar a la revisión", exact: true }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  await page
    .getByRole("navigation", { name: "Celdas de texto libre" })
    .getByRole("button", { name: /Diagnostico, fila 3/ })
    .click();
  await page
    .getByRole("complementary", { name: "Inspector del hallazgo" })
    .getByRole("button", { name: "Aceptar propuesta", exact: true })
    .click();
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" }).click(),
  ]);
  const output = readFileSync((await file.path())!, "utf8");
  expect(output).toContain("2024-03-12");
  expect(output).not.toMatch(/12345678Z|87654321X|Tension_Arterial|Grupo_Sanguineo/);
});

test("Astra A04/A05 · truthful text status, short mobile treatment labels, result action beside progress", async ({
  page,
}) => {
  const source = readFileSync(path.resolve(__dirname, "fixtures/b2-clinical-32.csv"), "utf8");
  await page.setViewportSize({ width: 320, height: 800 });
  await upload(page, source);
  await page.getByRole("button", { name: /Aplicar propuestas recomendadas/ }).click();
  const aside = page.getByRole("complementary", { name: "Vista previa y comprobación" });
  await expect(aside).toContainText(/\d+ columnas por analizar/);
  const clinical = await openGroup(page, "Información clínica");
  const dates = await openGroup(page, "Edad y fechas");
  for (const width of [320, 375, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [name, value, label, description] of [
      [
        "Diagnostico",
        "process-as-text",
        "Conservar y revisar",
        "Conservar tras comprobación local",
      ],
      ["Fecha_Nacimiento", "birth-year", "Solo año", "Conservar únicamente el año"],
    ]) {
      const select = page.getByLabel("Tratamiento " + name, { exact: true });
      await expect(select).toHaveValue(value);
      await expect(select.locator("option:checked")).toHaveText(label);
      await expect(select).toHaveAccessibleDescription(description);
      await select.focus();
      await expect(select).toBeFocused();
      const geometry = await select.evaluate((element: HTMLSelectElement) => {
        const cs = getComputedStyle(element);
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d")!;
        ctx.font = cs.font;
        const textWidth = ctx.measureText(element.selectedOptions[0].textContent!).width;
        return {
          textWidth,
          usable:
            element.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24,
        };
      });
      expect(geometry.textWidth).toBeLessThan(geometry.usable);
      const parent = name === "Diagnostico" ? clinical : dates;
      await parent.screenshot({ path: test.info().outputPath(`A05-${name}-${width}.png`) });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.getByRole("button", { name: "Continuar a la revisión", exact: true }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  const progress = page.getByRole("status", { name: "Progreso de la revisión de texto libre" });
  await expect(progress).toContainText("Decisiones pendientes: 0");
  const result = page.getByRole("button", { name: "Ver resultado", exact: true });
  await expect(result).toHaveCount(1);
  await expect(
    page.locator(".sx-r3-cells-tools").getByRole("button", { name: "Ver resultado", exact: true })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Reprocesar celdas de texto libre" })).toBeHidden();
  for (const width of [1440, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(result).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath(`A04-cells-${width}.png`) });
  }
  await page.locator(".sx-cells-reprocess summary").click();
  page.once("dialog", async (d) => {
    expect(d.message()).toContain("reinicia");
    await d.dismiss();
  });
  await page.getByRole("button", { name: "Reprocesar celdas de texto libre" }).click();
  await expect(result).toBeVisible();
  await page.getByRole("button", { name: "Volver a preparar datos" }).click();
  await expect(aside).toContainText(/\d+ celdas procesadas · 0 decisiones pendientes · 0 errores/);
  await expect(aside).not.toContainText(/columnas por analizar/);
});

test("Astra residual · advanced KEEP cannot settle clinical text with a labelled identity", async ({
  page,
}) => {
  await upload(page, "NHC,Diagnostico\nP-001,Asma\nP-002,Paciente: Carmen Sánchez.\n");
  const advanced = page.locator("details.sx-d026-advanced");
  await advanced.locator(":scope > summary").click();
  const row = advanced
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "Diagnostico", exact: true }) });
  await expect(row).toContainText("Conservar · requiere revisión local");
  await expect(row).toContainText("Requiere revisión");
  await row.getByRole("button", { name: "Diagnostico", exact: true }).click();
  await advanced
    .getByLabel("Clasificación del revisor para Diagnostico")
    .selectOption("insensitive");
  await expect(row).toContainText("Conservar · requiere revisión local");
  await expect(row).toContainText("Requiere revisión");
  await advanced.locator(":scope > summary").click();
  const treatment = page.getByLabel("Tratamiento Diagnostico", { exact: true });
  if (!(await treatment.isVisible())) await openGroup(page, "Información clínica");
  await treatment.selectOption("process-as-text");
  await page.getByRole("button", { name: "Continuar a la revisión", exact: true }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  const queue = page.getByRole("navigation", { name: "Celdas de texto libre" });
  await expect(queue.getByRole("button", { name: /Diagnostico, fila 2/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver resultado", exact: true })).toHaveCount(0);
});

test("human semantic correction · generic column and clinical episode require deliberate confirmation", async ({
  page,
}) => {
  await upload(
    page,
    "NHC,CampoLibre1,Codigo_Episodio,Diagnostico\nP-001,Carmen Sánchez,EP-A,Asma\nP-002,Luis Pérez,EP-B,Asma\n"
  );
  const advanced = page.locator("details.sx-d026-advanced");
  await advanced.locator(":scope > summary").click();
  async function classify(h: string, accept: boolean, warning: string) {
    await advanced.getByRole("button", { name: h, exact: true }).click();
    const select = advanced.getByLabel("Clasificación del revisor para " + h);
    const previous = await select.inputValue();
    page.once("dialog", async (d) => {
      expect(d.message()).toContain(h);
      expect(d.message()).toContain(warning);
      if (accept) await d.accept();
      else await d.dismiss();
    });
    await select.selectOption("insensitive");
    await expect(select).toHaveValue(accept ? "insensitive" : previous);
  }
  await classify("CampoLibre1", false, "no ha podido determinar");
  await classify("CampoLibre1", true, "no ha podido determinar");
  await classify("Codigo_Episodio", true, "no permite localizar al paciente");
  await expect(
    page.getByRole("status", { name: "Datos de la configuración estructurada" })
  ).toContainText("Exportación estructurada preparada: Sí");
  // A purpose change invalidates both confirmations. The advanced row and the
  // main confirmation panel show the pending scope, not a false settled state.
  page.once("dialog", (d) => d.accept());
  await page.getByLabel("Política de privacidad:").selectOption("strict");
  const pending = page.getByRole("region", { name: "Conservaciones pendientes de confirmación" });
  await expect(pending).toContainText("CampoLibre1");
  await expect(pending).toContainText("Codigo_Episodio");
  const row = advanced
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "CampoLibre1", exact: true }) });
  await expect(row).toContainText("Por confirmar conservación");
  page.once("dialog", async (d) => {
    expect(d.message()).toContain("Codigo_Episodio");
    await d.dismiss();
  });
  await pending.getByRole("button", { name: "Confirmar conservaciones indicadas" }).click();
  await expect(pending).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await pending.getByRole("button", { name: "Confirmar conservaciones indicadas" }).click();
  await expect(pending).toHaveCount(0);
  const gate = page.locator("details.sx-privacy-diagnostic:not([open]) > summary");
  if (await gate.isVisible()) await gate.click();
  await page.getByRole("button", { name: "Comprobación de privacidad", exact: true }).click();
  await expect(
    page.getByText(/Conservaciones originales confirmadas por el profesional/)
  ).toBeVisible();
  await page.getByRole("button", { name: "Ir al resultado", exact: true }).click();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" }).click(),
  ]);
  const output = readFileSync((await file.path())!, "utf8");
  expect(output).toContain("Carmen Sánchez");
  expect(output).toContain("EP-A");
  expect(output).not.toContain("P-001");
});
