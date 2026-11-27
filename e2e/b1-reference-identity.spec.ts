import { createRequire } from "node:module";
import { selectFiles } from "./harness/flows";
import { packWordprocessingDocument } from "../app-v4/src/output/word-package";
import { PDFDocument, StandardFonts } from "pdf-lib";
const XLSX = createRequire(__filename)("../lib/xlsx.full.min.js");
// Independent synthetic inputs: no dependence on the Safe output serializer.
async function narrativeDocx(source: string) {
  const escaped = source.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return packWordprocessingDocument(
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${escaped}</w:t></w:r></w:p></w:body></w:document>`
  );
}
async function narrativePdf(source: string) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage([800, 600]).drawText(source, { x: 35, y: 550, size: 11, font });
  return pdf.save();
}
function readCorrespondence(bytes: Buffer) {
  const wb = XLSX.read(bytes, { type: "buffer" });
  expect(wb.SheetNames).toEqual([
    "Aviso confidencial",
    "Identidad del paciente",
    "Otras correspondencias",
  ]);
  const rows = (name: string): string[][] =>
    XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: "" });
  for (const name of wb.SheetNames) {
    for (const cell of Object.values(wb.Sheets[name]) as Array<{ f?: string }>)
      expect(cell?.f).toBeUndefined();
  }
  return { identity: rows("Identidad del paciente"), other: rows("Otras correspondencias") };
}
import JSZip from "jszip";
import { extractPdfText, readableText } from "./harness/pdf-readback";
import { openPrivacyGate } from "./harness/flows";
import { test, expect } from "./harness/fixtures";
import { buildHighVolumeText } from "./harness/flows";
import { readFileSync } from "node:fs";
async function start(page: import("@playwright/test").Page, text: string) {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Pegar texto" }).fill(text);
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
}
async function preview(page: import("@playwright/test").Page, kind: string, count: number) {
  const panel = page.getByRole("region", { name: "Seudonimización de identidad" });
  await panel.getByRole("button", { name: "Elegir referencia y seudonimizar" }).click();
  await panel.getByRole("combobox", { name: "Identificador de referencia" }).selectOption(kind);
  await panel
    .getByRole("checkbox", { name: "Seleccionar referencias para seudonimizar", exact: true })
    .check();
  await panel.getByRole("button", { name: "Revisar seudonimización", exact: true }).click();
  const group = panel.getByRole("group", { name: "Confirmar seudonimización" });
  await expect(group.getByRole("listitem")).toHaveCount(count);
  return group;
}
async function safe(page: import("@playwright/test").Page) {
  await openPrivacyGate(page);
  await expect(page.getByText("Preparado", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ir al resultado", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar como TXT (.txt)", exact: true }).click(),
  ]);
  return readFileSync(await download.path(), "utf8");
}
test("B1: modified contact, undo, all contacts then six independent NHC codes and separate artifacts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await start(page, buildHighVolumeText());
  await expect(page.getByRole("checkbox", { name: /Mostrar XXX/ })).toBeChecked();
  const categories = page.getByRole("region", { name: "Categorías detectadas" });
  const direct = categories.getByRole("button", { name: /Contacto y documentos/ });
  const patient = categories.getByRole("button", { name: /Identidad de paciente/ });
  const treatment = page.getByRole("region", { name: "Tratamientos por categoría" });
  const inspector = page.getByRole("complementary", { name: "Inspector del hallazgo" });
  await inspector.getByLabel("Sustitución", { exact: true }).fill("DATO-RETIRADO");
  await expect(
    treatment.getByRole("checkbox", { name: "Seleccionar todos los compatibles" })
  ).toBeDisabled();
  await expect(treatment).toContainText("desbloquear la selección");
  await inspector.getByRole("button", { name: "Aplicar modificación", exact: true }).click();
  await expect(direct).toContainText("17/18 pendientes");
  await treatment.getByRole("button", { name: "Ver decisión 12345670A", exact: true }).click();
  await inspector.getByRole("button", { name: "Deshacer decisión", exact: true }).click();
  await expect(direct).toContainText("18/18 pendientes");
  await treatment
    .getByRole("checkbox", { name: "Seleccionar todos los compatibles", exact: true })
    .check();
  await treatment.getByRole("button", { name: "Revisar selección", exact: true }).click();
  await treatment.getByRole("button", { name: "Confirmar 18 eliminaciones", exact: true }).click();
  await expect(direct).toContainText("0/18 pendientes");
  await expect(patient).toHaveAttribute("aria-pressed", "true");
  const group = await preview(page, "nhc", 6);
  await expect(patient).toContainText("6/6 pendientes");
  await expect(group).toContainText("PAC_006");
  await page.screenshot({ path: test.info().outputPath("identidad-preview.png"), fullPage: true });
  await group
    .getByRole("button", { name: "Confirmar tratamiento de 6 identificadores", exact: true })
    .click();
  await expect(patient).toContainText("0/6 pendientes");
  await expect(direct).toContainText("0/18 pendientes");
  const out = await safe(page);
  for (let i = 0; i < 6; i++) {
    expect(out).toContain("PAC_00" + (i + 1));
    expect(out).not.toContain("0044231" + i);
  }
  expect(out).not.toContain("CONFIDENTIAL");
  expect(out.match(/XXX/g)).toHaveLength(18);
  expect(out).not.toContain("12345670A");
  await page.getByRole("button", { name: "Descargar informe de auditoría", exact: true }).click();
  await page.getByLabel("Formato de informe").selectOption("txt");
  const [auditDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Confirmar descarga confidencial", exact: true }).click(),
  ]);
  const audit = readFileSync(await auditDownload.path(), "utf8");
  expect(audit).toContain("00442310");
  expect(audit).toContain("PAC_001");
  expect(audit).toContain("Correspondencias de identidad");
  expect(audit).toContain("XXX");
  for (const format of ["pdf", "docx"] as const) {
    await page.getByRole("button", { name: "Descargar informe de auditoría", exact: true }).click();
    await page.getByLabel("Formato de informe").selectOption(format);
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Confirmar descarga confidencial", exact: true }).click(),
    ]);
    expect(file.suggestedFilename()).toMatch(new RegExp(format + "$"));
    await file.saveAs(test.info().outputPath("audit-synthetic." + format));
    const bytes = readFileSync(await file.path());
    const contents =
      format === "pdf"
        ? readableText(await extractPdfText(new Uint8Array(bytes)))
        : await (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
    expect(contents).toContain("PAC_001");
    expect(contents).toContain("00442310");
    expect(contents).toContain("XXX");
  }
  await page
    .getByRole("button", { name: "Descargar tabla de correspondencias (.xlsx)", exact: true })
    .click();
  const [table] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Confirmar descarga confidencial", exact: true }).click(),
  ]);
  expect(table.suggestedFilename()).toMatch(/xlsx$/);
  const mapping = readCorrespondence(readFileSync(await table.path()));
  expect(mapping.identity).toEqual([
    ["Identificador original", "Código asignado"],
    ...Array.from({ length: 6 }, (_, i) => ["0044231" + i, "PAC_00" + (i + 1)]),
  ]);
  expect(mapping.other).toHaveLength(19);
  expect(mapping.other.slice(1).every((row) => row[1] === "XXX")).toBe(true);
  expect(mapping.other.flat()).not.toContain("00442310");
  expect(mapping.other.flat()).toContain("12345670A");
  await table.saveAs(test.info().outputPath("correspondencias-synthetic.xlsx"));
  await page.screenshot({ path: test.info().outputPath("resultado-t3.png"), fullPage: true });
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole("button", { name: "Descargar informe de auditoría", exact: true }).click();
    const confirm = page.getByRole("group", { name: "Confirmación de descarga confidencial" });
    await expect(confirm).toBeVisible();
    await expect(page.getByLabel("Formato de informe")).toBeVisible();
    await confirm.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.screenshot({
      path: test.info().outputPath(`confirmacion-${width}.png`),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Cancelar descarga confidencial", exact: true }).click();
    await page.screenshot({
      path: test.info().outputPath(`resultado-${width}.png`),
      fullPage: true,
    });
  }
});
for (const [kind, source, original, count] of [
  ["nhc", "NHC: 00012345. NHC: 00067890. NHC: 00012345. Diagnóstico: asma.", "00012345", 3],
  ["dni", "DNI 12345670A. Diagnóstico: asma.", "12345670A", 1],
  ["paciente", "Paciente Carmen Sánchez. Diagnóstico: asma.", "Carmen Sánchez", 1],
] as const) {
  test("B1 sole reference: " + kind, async ({ page }) => {
    await start(page, source);
    const group = await preview(page, kind, count);
    await group
      .getByRole("button", {
        name: "Confirmar tratamiento de " + count + " identificadores",
        exact: true,
      })
      .click();
    const out = await safe(page);
    expect(out).toContain("PAC_001");
    expect(out).not.toContain(original);
    expect(out).toContain("Diagnóstico: asma.");
    if (kind === "nhc") {
      expect(out.match(/PAC_001/g)).toHaveLength(2);
      expect(out.match(/PAC_002/g)).toHaveLength(1);
    }
    await page
      .getByRole("button", { name: "Descargar tabla de correspondencias (.xlsx)", exact: true })
      .click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Confirmar descarga confidencial", exact: true }).click(),
    ]);
    const mapping = readCorrespondence(readFileSync(await download.path()));
    expect(mapping.identity).toEqual([
      ["Identificador original", "Código asignado"],
      [original, "PAC_001"],
      ...(kind === "nhc" ? [["00067890", "PAC_002"]] : []),
    ]);
    expect(mapping.other).toEqual([["Valor original", "Valor sustituido"]]);
  });
}

for (const format of ["paste", "txt", "docx", "pdf"] as const) {
  test(`B1 narrative parity: ${format}`, async ({ page }) => {
    const source = "Documento del paciente: NIE X1234567L. NHC: 00442310. Diagnóstico: asma.";
    await page.goto("/");
    if (format === "paste") await page.getByRole("textbox", { name: "Pegar texto" }).fill(source);
    else {
      const bytes =
        format === "txt"
          ? Buffer.from(source)
          : Buffer.from(
              format === "docx" ? await narrativeDocx(source) : await narrativePdf(source)
            );
      await selectFiles(page, {
        name: `synthetic.${format}`,
        mimeType:
          format === "txt"
            ? "text/plain"
            : format === "docx"
              ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : "application/pdf",
        buffer: bytes,
      });
    }
    await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: /Mostrar XXX/ })).toBeChecked();
    const treatment = page.getByRole("region", { name: "Tratamientos por categoría" });
    await treatment
      .getByRole("checkbox", { name: "Seleccionar todos los compatibles", exact: true })
      .check();
    await treatment.getByRole("button", { name: "Revisar selección", exact: true }).click();
    await treatment.getByRole("button", { name: /Confirmar 1 eliminaci/ }).click();
    const group = await preview(page, "nhc", 1);
    await group.getByRole("button", { name: /Confirmar tratamiento de 1 identificador/ }).click();
    const out = await safe(page);
    expect(out.replace(/\s+/g, " ").trim()).toBe(
      "Documento del paciente: NIE XXX. NHC: PAC_001. Diagnóstico: asma."
    );
    await page
      .getByRole("button", { name: "Descargar tabla de correspondencias (.xlsx)", exact: true })
      .click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Confirmar descarga confidencial", exact: true }).click(),
    ]);
    expect(readCorrespondence(readFileSync(await download.path()))).toEqual({
      identity: [
        ["Identificador original", "Código asignado"],
        ["00442310", "PAC_001"],
      ],
      other: [
        ["Valor original", "Valor sustituido"],
        ["X1234567L", "XXX"],
      ],
    });
  });
}

for (const format of ["paste", "txt", "docx", "pdf"] as const) {
  test(`B1 explicit visit headings: ${format}`, async ({ page }) => {
    const source = "NHC: 00442310.\nVisita:\nAsma.\nVisita:\nMejoría clínica.";
    await page.goto("/");
    if (format === "paste") await page.getByRole("textbox", { name: "Pegar texto" }).fill(source);
    else {
      let bytes: Uint8Array;
      if (format === "txt") bytes = Buffer.from(source);
      else if (format === "docx") {
        const paras = source
          .split("\n")
          .map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`)
          .join("");
        bytes = await packWordprocessingDocument(
          `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}</w:body></w:document>`
        );
      } else {
        const pdf = await PDFDocument.create();
        const font = await pdf.embedFont(StandardFonts.Helvetica);
        const sheet = pdf.addPage([800, 600]);
        source
          .split("\n")
          .forEach((line, i) => sheet.drawText(line, { x: 35, y: 550 - i * 23, size: 12, font }));
        bytes = await pdf.save();
      }
      await selectFiles(page, {
        name: `synthetic-visits.${format}`,
        mimeType:
          format === "txt"
            ? "text/plain"
            : format === "docx"
              ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : "application/pdf",
        buffer: Buffer.from(bytes),
      });
    }
    await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
    const numbering = page.getByRole("checkbox", {
      name: /encabezados corresponden a visitas del mismo paciente/,
    });
    await expect(numbering).not.toBeChecked();
    await numbering.check();
    await expect(numbering).toBeChecked();
    await numbering.uncheck();
    await numbering.check();
    const group = await preview(page, "nhc", 1);
    await group.getByRole("button", { name: /Confirmar tratamiento de 1 identificador/ }).click();
    const out = await safe(page);
    expect(out.replace(/\s+/g, " ").trim()).toBe(
      "NHC: PAC_001. Visita 1: Asma. Visita 2: Mejoría clínica."
    );
    await page.getByRole("button", { name: "Descargar informe de auditoría", exact: true }).click();
    await page.getByLabel("Formato de informe").selectOption("txt");
    const [audit] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Confirmar descarga confidencial", exact: true }).click(),
    ]);
    expect(readFileSync(await audit.path(), "utf8")).toContain(
      "Se han numerado 2 encabezados de visita"
    );
  });
}
