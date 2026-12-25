import { openPrivacyGate } from "./harness/flows";
import { openAdvancedColumns } from "./harness/flows";
/**
 * REC-04 WU-D composed product journey: header detection → Configure
 * options → existing Review/Gate → CSV/XLSX Export on ONE synthetic
 * hospital-style workbook.
 *
 * This is a real end-to-end composition, not isolated unit tests: a
 * two-sheet workbook (`Portada` cover + `Urgencias` data with explanatory
 * rows before the real header) traverses explicit sheet selection,
 * explicit header-row selection, Study-ID prefix + visit-numbering options,
 * free-text review, the Privacy Gate and Safe/Confidential export.
 *
 * Covered composed oracles (handoff §5 WU-D):
 *  - metadata-before-header XLSX + explicit sheet/header handling reaches
 *    the correct Configure schema;
 *  - custom prefix and visit numbering reach Safe CSV and Safe XLSX
 *    consistently;
 *  - Safe XLSX contains no originals/correspondence and preserves useful
 *    typed values/blanks;
 *  - Confidential XLSX contains authorized correspondence only and cannot
 *    download without the additional confirmation;
 *  - existing REC-03 free-text review/date semantics still gate output;
 *  - no new workflow step/route/class/mode appears.
 *
 * The workbook is generated deterministically at test time with the
 * GOVERNED same-origin SheetJS bundle (`lib/xlsx.full.min.js`, the exact
 * bytes `/vendor/xlsx.full.min.js` serves) evaluated in a sandbox — the
 * same pattern `app-v4/src/structured/excel.test.ts` uses. No committed
 * binary fixture, no PHI, no network (the auto no-network fixture from
 * ./harness/fixtures applies to every test).
 */
import { expect, test } from "./harness/fixtures";
import { keepOriginalThroughUi, selectFiles } from "./harness/flows";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import type { Page } from "@playwright/test";

const REPO_LIB = path.resolve(__dirname, "..", "lib", "xlsx.full.min.js");

type XlsxAuthoringLib = {
  read(bytes: Uint8Array, options: { type: "array"; cellDates?: boolean }): WorkbookLike;
  utils: {
    book_new(): Record<string, unknown>;
    book_append_sheet(workbook: Record<string, unknown>, sheet: unknown, name: string): void;
    aoa_to_sheet(rows: readonly (string | number | boolean | null)[][]): Record<string, unknown>;
  };
  write(workbook: unknown, options: { type: "array"; bookType: "xlsx" }): ArrayBuffer;
};

type WorkbookLike = {
  SheetNames: string[];
  Sheets: Record<string, Record<string, { t?: string; v?: unknown }>>;
};

function loadGovernedXlsx(): XlsxAuthoringLib {
  const code = fs.readFileSync(REPO_LIB, "utf8");
  const context: Record<string, unknown> = { window: {}, console };
  vm.createContext(context);
  vm.runInContext(`${code}\n;this.__loaded = window.XLSX;`, context);
  const lib = context.__loaded as XlsxAuthoringLib;
  if (!lib || typeof lib.read !== "function" || typeof lib.write !== "function") {
    throw new Error("Governed SheetJS bundle did not load in the Playwright sandbox.");
  }
  return lib;
}

const XLSX = loadGovernedXlsx();

/** Deterministic synthetic hospital-style workbook bytes (no PHI). */
function buildHospitalWorkbookBytes(formulaLike = false): Buffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([["Hospital General"], ["informe interno"]]),
    "Portada"
  );
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Hospital General", "Registro de visitas", "Confidencial"],
    ["Semana 12"],
    [],
    [
      "NHC",
      "DNI",
      "Fecha_Visita",
      "Fecha_Nacimiento",
      "Centro",
      "Diagnostico",
      "Notas",
      "Edad_Num",
      "Atiende",
      "CampoLibre1",
    ],
    [
      "P-001",
      "12345678A",
      "2023-01-10",
      "1954-03-12",
      "Norte",
      "Gripe A",
      "Paciente Carmen Ruiz atendida el 12/03/2024",
      34,
      true,
      formulaLike ? "=CMD(1)" : "nota =CMD(1)",
    ],
    [
      "P-001",
      "12345678A",
      "2023-02-14",
      "1954-03-12",
      "Norte",
      "Gripe A",
      "Control de Carmen Ruiz el 20/03/2024",
      34,
      false,
      "nota simple",
    ],
    ["P-002", "87654321B", "2023-03-15", "1980-07-04", "Sur", "Fractura", "", 41, true, null],
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, "Urgencias");
  return Buffer.from(XLSX.write(workbook, { type: "array", bookType: "xlsx" }));
}

function readWorkbook(bytes: Uint8Array): WorkbookLike {
  return XLSX.read(bytes, { type: "array", cellDates: false });
}

function cellValues(workbook: WorkbookLike, sheet: string): unknown[] {
  return Object.values(workbook.Sheets[sheet] ?? {}).map((cell) => cell.v);
}

/** Materialize the synthetic workbook as an uploadable `.xlsx` temp file. */
function materializeWorkbook(formulaLike = false): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rec04-wud-"));
  const file = path.join(dir, "hospital-urgencias.xlsx");
  fs.writeFileSync(file, buildHospitalWorkbookBytes(formulaLike));
  return file;
}

function columnRow(page: Page, header: string) {
  return page
    .getByRole("table", { name: "Lista de clasificación de columnas" })
    .locator("tbody tr")
    .filter({ has: page.getByRole("button", { name: header }) });
}

/** Select one comparative row so its contextual inspector controls render. */
async function selectColumn(page: Page, header: string): Promise<void> {
  await columnRow(page, header).getByRole("button", { name: header }).click();
}

/** Upload the workbook, pick the sheet + header row explicitly, configure fully. */
async function createAndConfigureComposedJob(page: Page, formulaLike = false): Promise<void> {
  const xlsx = materializeWorkbook(formulaLike);
  await page.goto("/");
  await selectFiles(page, xlsx);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  // Quiet shell (#84): the structured job lands in its real Configure
  // workspace. Issue #84 correction: the internal kind is not header chrome,
  // so the persistent header fact asserted here is the job NAME.
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
    "hospital-urgencias.xlsx"
  );

  // No new step/mode appears: the quiet shell (#84) has no universal
  // navigation. Before any cell is routed to free text there is NO «Continuar
  // a la revisión» detour (issue #85 §3.4): the canonical onward action is
  // the factual privacy check.
  await expect(page.getByRole("button", { name: "Continuar a la revisión" })).toHaveCount(0);
  // Issue #85 F1 (CORA-85-01 correction 2): no structured configuration exists
  // yet (no sheet loaded, no header row confirmed), so the Privacy Gate is NOT
  // reachable — the action is never offered and the handler would no-op.
  await expect(
    page.getByRole("button", { name: "Comprobación de privacidad", exact: true })
  ).toHaveCount(0);

  // Explicit multi-sheet selection first: never the silent first sheet.
  await expect(page.getByRole("heading", { name: "Selecciona una hoja" })).toBeVisible();
  await page.getByLabel("Hoja", { exact: true }).selectOption("Urgencias");
  await page.getByRole("button", { name: "Cargar hoja" }).click();

  // Ambiguous cover line + real header: explicit header-row choice, never a
  // silent first row. Row 4 (0-based index 3) is the real header.
  await expect(
    page.getByRole("heading", { name: "Selecciona la fila de encabezado" })
  ).toBeVisible();
  // Issue #85 F1: still no resolved configuration (header row pending) — the
  // Privacy Gate action remains absent through sheet selection.
  await expect(
    page.getByRole("button", { name: "Comprobación de privacidad", exact: true })
  ).toHaveCount(0);
  await page.getByLabel("Fila de encabezado", { exact: true }).selectOption("3");
  await page.getByRole("button", { name: "Usar la fila 4 como encabezado" }).click();

  // The resolved schema reaches Configure: 10 hospital columns.
  const summary = page.getByRole("status", { name: "Datos de la configuración estructurada" });
  await expect(summary).toContainText("Columnas: 10");
  // Issue #85 F1: the resolved configuration makes the Privacy Gate reachable
  // again and the factual onward action is offered once more.
  await expect(
    page.getByRole("button", { name: "Comprobación de privacidad", exact: true })
  ).toHaveCount(1);

  await openAdvancedColumns(page);
  await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");
  await selectColumn(page, "Fecha_Visita");
  await page.getByLabel("Rol de fecha para Fecha_Visita").selectOption("visit");
  await selectColumn(page, "Fecha_Nacimiento");
  await page.getByLabel("Rol de fecha para Fecha_Nacimiento").selectOption("birth");
  await selectColumn(page, "Notas");
  await page.getByLabel("Acción del revisor para Notas").selectOption("process-as-text");

  await selectColumn(page, "Atiende");
  await page.getByLabel("Clasificación del revisor para Atiende").selectOption("insensitive");
  await selectColumn(page, "CampoLibre1");
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("CampoLibre1");
    await dialog.accept();
  });
  await page.getByLabel("Clasificación del revisor para CampoLibre1").selectOption("insensitive");
  await expect(summary).toContainText("Columnas que requieren revisión: 1");

  // Stronger authorities visibly lock their derived action.
  await expect(columnRow(page, "NHC")).toContainText("ID de estudio");
  await expect(columnRow(page, "NHC")).toContainText("derivado/bloqueado");
  await expect(columnRow(page, "Fecha_Visita")).toContainText("Política de fechas");
  await expect(columnRow(page, "Centro")).toContainText("Seudonimizar");
  await expect(columnRow(page, "Diagnostico")).toContainText("Conservar");
  await expect(columnRow(page, "Notas")).toContainText("Revisar el texto de las celdas");

  // D025 C2: Output options are immediately visible in the approved
  // patient/ID/visits panel, not hidden behind a summary disclosure.
  // The same V4 domain callbacks and downstream Safe checks remain in force.
  await expect(page.getByLabel("Prefijo personalizado")).toBeVisible();
  await page.getByLabel("Prefijo personalizado").fill("hs1");
  await expect(page.getByLabel("Añadir columna Visita_Num")).toBeChecked();
  const facts = page.getByRole("group", {
    name: "Ejemplo del formato de identificación (ficticio)",
  });
  await expect(facts).toContainText("2 pacientes");
  await expect(facts).toContainText("HS1_001");
  const exactAge = page.getByLabel("Tratamiento Edad_Num", { exact: true });
  if (!(await exactAge.isVisible())) await page.getByText("Edad y fechas", { exact: true }).click();
  await exactAge.selectOption("exact-age");
  await expect(summary).toContainText("Columnas que requieren revisión: 0");
}

/** Decide every pending detection of the active free-text cell workspace. */
async function decideActiveCell(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Pendientes", exact: true }).click();
  const workspaceProgress = page.getByRole("status", {
    name: "Progreso de la revisión",
    exact: true,
  });
  const pendingCount = workspaceProgress.locator('dt:text-is("Pendientes:") + dd');
  const queue = page.getByRole("navigation", { name: "Celdas de texto libre" });
  const activeLabel = await queue
    .locator('button[aria-current="true"] span.font-semibold')
    .innerText();
  for (let guard = 0; guard < 30; guard += 1) {
    const current = await queue
      .locator('button[aria-current="true"] span.font-semibold')
      .innerText();
    if (current !== activeLabel) {
      // The new cell has its own inspector/filter. Prove the original cell
      // completed, rather than inadvertently deciding the new cell here.
      await expect(
        queue.getByRole("button", { name: new RegExp(activeLabel + " Preparada") })
      ).toBeVisible();
      return;
    }
    if ((await pendingCount.innerText()).trim() === "0") break;
    await page
      .getByRole("list", { name: "Hallazgos", exact: true })
      .getByRole("button")
      .first()
      .click();
    const accept = page.getByRole("button", { name: "Aceptar propuesta", exact: true });
    if (await accept.isEnabled()) await accept.click();
    else await keepOriginalThroughUi(page);
  }
  await expect(pendingCount).toHaveText("0");
}

async function reviewComposedFreeText(page: Page, blocked = false): Promise<void> {
  await page.getByRole("button", { name: "Continuar a la revisión" }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  const progress = page.getByRole("status", { name: "Progreso de la revisión de texto libre" });
  await expect(progress).toContainText("Celdas: 2");
  await page.getByRole("button", { name: /Notas, fila 1/ }).click();
  await decideActiveCell(page);
  await page.getByRole("button", { name: /Notas, fila 2/ }).click();
  await decideActiveCell(page);
  await expect(progress).toContainText("Decisiones pendientes: 0");
  await expect(progress).toContainText(
    `Revisión de texto libre preparada: ${blocked ? "No" : "Sí"}`
  );
}

async function openComposedGate(page: Page): Promise<void> {
  await openPrivacyGate(page);
  const gateFacts = page.getByRole("status", { name: "Datos de la salida estructurada" });
  await expect(gateFacts).toContainText("Columnas: 10");
  await expect(gateFacts).toContainText("Columnas que requieren revisión: 0");
  await expect(gateFacts).toContainText("Columnas no compatibles: 0");
  await expect(page.getByRole("region", { name: "Punto de control de la decisión" })).toContainText(
    "Preparado"
  );
}

test("composed hospital workbook traverses sheet/header → options → review → gate → Safe CSV + Safe XLSX", async ({
  page,
}) => {
  await createAndConfigureComposedJob(page);
  await reviewComposedFreeText(page);
  await openComposedGate(page);

  await page.getByRole("button", { name: "Ir al resultado" }).click();

  // Safe CSV: custom prefix + visit numbering compose consistently.
  const safeDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar salida estructurada segura (.csv)" }).click();
  const safeDownload = await safeDownloadPromise;
  const safeCsv = fs.readFileSync((await safeDownload.path())!, "utf8");
  const lines = safeCsv.split("\n");
  expect(lines[0]).toBe(
    "ID_ESTUDIO,Visita_Num,Fecha_Visita,Fecha_Nacimiento,Centro,Diagnostico,Notas,Edad_Num,Atiende,CampoLibre1"
  );
  expect(lines).toHaveLength(4);
  expect(lines[1].split(",")[0]).toBe("HS1_001");
  expect(lines[2].split(",")[0]).toBe("HS1_001");
  expect(lines[3].split(",")[0]).toBe("HS1_002");
  // 1-based occurrence per patient in input row order.
  expect(lines[1].split(",")[1]).toBe("1");
  expect(lines[2].split(",")[1]).toBe("2");
  expect(lines[3].split(",")[1]).toBe("1");
  // REC12-GAP-06 / D026: explicitly confirmed exact age in Standard preserves
  // exact original ages in Safe CSV; DOB-role age-at-visit is a separate rule.
  expect(lines.map((row) => row.split(",")[7]).slice(1)).toEqual(["34", "34", "41"]);
  expect(safeCsv).toContain("2023-01");
  expect(safeCsv).toContain("QID_001");
  expect(safeCsv).toContain("Gripe A");
  expect(safeCsv).toContain("=CMD(1)");
  for (const leaked of [
    "P-001",
    "P-002",
    "12345678A",
    "87654321B",
    "2023-01-10",
    "1954-03-12",
    "Carmen Ruiz",
    "Norte",
  ]) {
    expect(safeCsv).not.toContain(leaked);
  }

  // Safe XLSX downloads directly (no confirmation) and reads back with
  // typed values/blanks, no originals, literal formula-like strings.
  const safeXlsxPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar salida estructurada segura (.xlsx)" }).click();
  const safeXlsxDownload = await safeXlsxPromise;
  const safeXlsxBytes = new Uint8Array(fs.readFileSync((await safeXlsxDownload.path())!));
  const safeWorkbook = readWorkbook(safeXlsxBytes);
  expect(safeWorkbook.SheetNames[0]).toBe("Data");
  const data = safeWorkbook.Sheets["Data"] ?? {};
  expect(data["A1"]?.v).toBe("ID_ESTUDIO");
  expect(data["B1"]?.v).toBe("Visita_Num");
  expect(data["A2"]?.v).toBe("HS1_001");
  expect(data["A4"]?.v).toBe("HS1_002");
  expect(data["B2"]).toMatchObject({ t: "n", v: 1 });
  expect(data["B3"]).toMatchObject({ t: "n", v: 2 });
  expect(data["H2"]).toMatchObject({ t: "n", v: 34 });
  expect(data["H3"]).toMatchObject({ t: "n", v: 34 });
  expect(data["H4"]).toMatchObject({ t: "n", v: 41 });
  expect(data["I2"]).toMatchObject({ t: "b", v: true });
  expect(data["J2"]?.t).toBe("s");
  expect(data["J2"]?.v).toBe("nota =CMD(1)");
  const seen = cellValues(safeWorkbook, "Data").concat(cellValues(safeWorkbook, "Summary"));
  for (const leaked of ["P-001", "P-002", "12345678A", "Carmen Ruiz", "Norte", "Sur"]) {
    expect(seen).not.toContain(leaked);
  }
});

test("structured Confidential TXT/XLSX require the additional confirmation before any download", async ({
  page,
}) => {
  await createAndConfigureComposedJob(page);
  await reviewComposedFreeText(page);
  await openComposedGate(page);
  await page.getByRole("button", { name: "Ir al resultado" }).click();

  // First TXT click downloads nothing and reveals the confirmation.
  await page
    .getByRole("button", { name: "Descargar auditoría confidencial estructurada (.txt)" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Confirmar descarga confidencial (.txt)" })
  ).toBeVisible();
  const missedTxt = await page.waitForEvent("download", { timeout: 1000 }).then(
    () => false,
    () => true
  );
  expect(missedTxt).toBe(true);

  // Cancel downloads nothing and resets the confirmation.
  await page.getByRole("button", { name: "Cancelar descarga confidencial" }).click();
  await expect(
    page.getByRole("heading", { name: "Confirmar descarga confidencial (.txt)" })
  ).toHaveCount(0);
  const missedCancel = await page.waitForEvent("download", { timeout: 1000 }).then(
    () => false,
    () => true
  );
  expect(missedCancel).toBe(true);

  // Explicit Confirm downloads exactly the selected TXT format once.
  await page
    .getByRole("button", { name: "Descargar auditoría confidencial estructurada (.txt)" })
    .click();
  const auditPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Confirmar descarga confidencial (.txt)" }).click();
  const auditDownload = await auditPromise;
  const audit = fs.readFileSync((await auditDownload.path())!, "utf8");
  expect(audit).toContain("CONFIDENTIAL");
  expect(audit).toContain("P-001");
  expect(audit).toContain("HS1_001");
  expect(audit).toContain("12345678A");
  await expect(
    page.getByRole("heading", { name: "Confirmar descarga confidencial (.txt)" })
  ).toHaveCount(0);

  // Confidential XLSX: first click downloads nothing; Confirm downloads the
  // authorized correspondence workbook (warning first).
  await page
    .getByRole("button", { name: "Descargar auditoría confidencial estructurada (.xlsx)" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Confirmar descarga confidencial (.xlsx)" })
  ).toBeVisible();
  const missedXlsx = await page.waitForEvent("download", { timeout: 1000 }).then(
    () => false,
    () => true
  );
  expect(missedXlsx).toBe(true);

  const xlsxPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Confirmar descarga confidencial (.xlsx)" }).click();
  const xlsxDownload = await xlsxPromise;
  const xlsxBytes = new Uint8Array(fs.readFileSync((await xlsxDownload.path())!));
  const workbook = readWorkbook(xlsxBytes);
  expect(workbook.SheetNames[0]).toBe("READ_FIRST");
  const warning = cellValues(workbook, "READ_FIRST")
    .map((value) => String(value ?? ""))
    .join("\n");
  expect(warning).toContain("CONFIDENTIAL");
  const table = cellValues(workbook, "Correspondence")
    .map((value) => String(value ?? ""))
    .join("\n");
  expect(table).toContain("P-001");
  expect(table).toContain("HS1_001");
  expect(table).toContain("12345678A");
  // Kept Safe-only clinical content never enters the audit.
  expect(table).not.toContain("Gripe A");
  expect(table).not.toContain("nota simple");
  expect(table).not.toContain("=CMD(1)");
});

// D026 residual gate supersedes the former Safe authorization of leading formula strings.
// Keep the original fixture as a negative browser witness; the positive fixture retains
// a literal formula-shaped substring, and the XLSX serializer's own tests retain =CMD(1).
test("D026 composed workbook refuses formula-like Safe cell despite completed review", async ({
  page,
}) => {
  await createAndConfigureComposedJob(page, true);
  await reviewComposedFreeText(page, true);
  await openPrivacyGate(page);
  await expect(
    page.getByText("Contenido con apariencia de fórmula · 1", { exact: true })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Ir al resultado" })).toBeDisabled();
});

test("B2 · real workbook readback for service retention and year-only birth date", async ({
  page,
}) => {
  const syntheticDate = "1978-06-14";
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["NHC", "Servicio_Clinico", "Fecha_Nacimiento"],
      ["SYNTH_A", "Reumatología", syntheticDate],
      ["SYNTH_A", "Dermatología", syntheticDate],
    ]),
    "Datos"
  );
  await page.goto("/");
  await selectFiles(page, {
    name: "synthetic-service.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(XLSX.write(wb, { type: "array", bookType: "xlsx" })),
  });
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
  await page.getByRole("button", { name: "Usar la fila 1 como encabezado" }).click();
  await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");
  await page.getByLabel("Tratamiento Servicio_Clinico", { exact: true }).selectOption("keep");
  await page.getByLabel("Tratamiento Fecha_Nacimiento", { exact: true }).selectOption("birth-year");
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const [safeFile] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.xlsx)" }).click(),
  ]);
  const safeBook = readWorkbook(new Uint8Array(fs.readFileSync(await safeFile.path())));
  const data = safeBook.Sheets.Data;
  expect(data.A2?.v).toBe("PAC_001");
  expect(data.A3?.v).toBe("PAC_001");
  expect(data.B2?.v).toBe(1);
  expect(data.B3?.v).toBe(2);
  expect(data.C2?.v).toBe("Reumatología");
  expect(data.C3?.v).toBe("Dermatología");
  expect(data.D2?.v).toBe("1978");
  expect(data.D3?.v).toBe("1978");
  expect(cellValues(safeBook, "Data")).not.toContain(syntheticDate);
  expect(cellValues(safeBook, "Data")).not.toContain("SYNTH_A");
  await page
    .getByRole("button", { name: "Descargar auditoría confidencial estructurada (.xlsx)" })
    .click();
  const [auditFile] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Confirmar descarga confidencial (.xlsx)" }).click(),
  ]);
  const auditBook = readWorkbook(new Uint8Array(fs.readFileSync(await auditFile.path())));
  expect(auditBook.SheetNames[0]).toBe("READ_FIRST");
  expect(cellValues(auditBook, "Correspondence")).toContain(syntheticDate);
  expect(cellValues(auditBook, "Correspondence")).toContain("1978");
  expect(cellValues(auditBook, "Correspondence")).not.toContain("Reumatología");
});

test("B2 · clinical recommendations preserve the 32-column workbook in Safe XLSX", async ({
  page,
}) => {
  const raw = fs
    .readFileSync(path.resolve(__dirname, "fixtures/b2-clinical-32.csv"), "utf8")
    .trim();
  const rows = raw.split(/\r?\n/).map((line) => line.split(","));
  expect(rows.every((row) => row.length === 32)).toBe(true);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "Datos");
  await page.goto("/");
  await selectFiles(page, {
    name: "clinical-32-synthetic.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(XLSX.write(wb, { type: "array", bookType: "xlsx" })),
  });
  await page.getByRole("button", { name: "Crear trabajo", exact: true }).click();
  await page.getByRole("button", { name: "Usar la fila 1 como encabezado" }).click();
  await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");
  await page.getByRole("button", { name: "Aplicar propuestas recomendadas" }).click();
  await page.getByRole("button", { name: "Continuar a la revisión", exact: true }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  await page.getByRole("button", { name: "Ver resultado", exact: true }).click();
  const [safeFile] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Descargar salida estructurada segura (.xlsx)" }).click(),
  ]);
  const safe = readWorkbook(new Uint8Array(fs.readFileSync(await safeFile.path())));
  const values = cellValues(safe, "Data");
  for (const value of [
    "Asma",
    "Budesonida",
    "Metformina",
    "Penicilina",
    "200 mg",
    "Neumología",
    "120/80",
    "A+",
    "2024-03-12",
    "2024-03-14",
    "1972",
  ])
    expect(values).toContain(value);
  expect(JSON.stringify(safe)).not.toMatch(
    /SINT-P001|EP-SINT-001|12345678Z|600123456|example\.invalid|1972-01-10|Calle Ficticia/
  );
  await page
    .getByRole("button", { name: "Descargar auditoría confidencial estructurada (.xlsx)" })
    .click();
  const [auditFile] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Confirmar descarga confidencial (.xlsx)" }).click(),
  ]);
  const audit = readWorkbook(new Uint8Array(fs.readFileSync(await auditFile.path())));
  expect(audit.SheetNames[0]).toBe("READ_FIRST");
  expect(cellValues(audit, "Correspondence")).toContain("EP-SINT-001");
  expect(cellValues(audit, "Correspondence")).toContain("1972-01-10");
});
