import { openPrivacyGate } from "./harness/flows";
/**
 * RC-C residual verification E2E — final retest of the auditor's P1 findings
 * (F-020 CIP autonómico, F-034 labelled passport, F-030 empty-label residues,
 * D06/O03 identity conflict) on the real production build.
 *
 * Every identifier and clinical witness is the synthetic auditor corpus
 * (`e2e/fixtures/rcc`, byte-identical to
 * `encargos/auditoria-independiente-rcb-20261126-400d452/p4.3/corpus/fixtures`).
 * No real patient data, no network (the shared fixture enforces the privacy
 * invariant), no retries.
 *
 * Oracles are derived from the ratified requirement, not from the candidate
 * output:
 *  - the four policies must detect the qualified identifiers through the real
 *    review controls and the downloaded TXT, DOCX and PDF must carry the same
 *    canonical Safe payload;
 *  - the protected values must be absent and the clinical witness must be
 *    byte-intact in every artifact;
 *  - no empty labelled field (`Número de historia: .`, `DNI ficticio ;`, …)
 *    may survive: the residue is removed together with its deleted value and
 *    never removes the neighbouring clinical clause;
 *  - a batch review produces one Safe PDF per prepared document with no
 *    source identifier, and the Safe summary carries no source content;
 *  - structured free-text cells get the same treatment in the Safe CSV/XLSX;
 *  - D06/O03: one selected study key with incompatible observed names blocks
 *    the structured output (and therefore every download) even though the
 *    Name column is removed; legitimate visits of one patient keep the same
 *    study ID and homonyms with different keys get different study IDs.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type { Page } from "@playwright/test";
import { parse as parseCsv } from "csv-parse/sync";
import JSZip from "jszip";

import { expect, test } from "./harness/fixtures";
import { openDetailedReview, selectFiles } from "./harness/flows";
import { extractPdfText, readableText } from "./harness/pdf-readback";

const RCC_DIR = path.resolve(__dirname, "fixtures/rcc");
const CLINICAL_WITNESS =
  "Diagnóstico: asma bronquial. Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL.";

/** Labelled identifier whose value was deleted, followed by an empty field. */
const EMPTY_LABEL_RESIDUE =
  /\b(?:N[úu]mero de historia|CIP auton[óo]mico|DNI fictici[oa]|NIE fictici[oa]|pasaporte fictici[oa]|tel[eé]fono)\b\s*[:;\-]?\s*(?:[.;]|$)/im;

type PolicyCase = { readonly id: string; readonly label: string };
const POLICIES: readonly PolicyCase[] = [
  { id: "standard", label: "Estándar" },
  { id: "external-ai", label: "IA externa" },
  { id: "longitudinal-research", label: "Investigación longitudinal" },
  { id: "strict", label: "Estricta" },
];

type TextCase = {
  readonly id: string;
  readonly file: string;
  /** Exact values the real review must show and the artifacts must not carry. */
  readonly protectedValues: readonly string[];
  /** Other source-only context that must not survive in the artifacts. */
  readonly absent: readonly string[];
  /** Documentary labels removed together with their now-empty value. */
  readonly removedLabels: readonly string[];
  /** Facts that must stay intact (clinical witness is always asserted). */
  readonly kept: readonly string[];
};

const TEXT_CASES: readonly TextCase[] = [
  {
    id: "C1-T506",
    file: "C1-T506.txt",
    protectedValues: ["88-112233", "4600012345"],
    absent: [],
    removedLabels: ["Número de historia", "CIP autonómico"],
    kept: [],
  },
  {
    id: "C1-T511",
    file: "C1-T511.txt",
    protectedValues: ["PAS-FICT-0001234"],
    absent: ["Avenida de los Olmos", "28080", "Madrid", "º B"],
    removedLabels: ["Pasaporte ficticio"],
    kept: ["Mismo domicilio."],
  },
  {
    id: "C1-T512",
    file: "C1-T512.txt",
    protectedValues: ["00000000T", "X0000000T", "PAS-FICT-0001234", "600123456"],
    absent: ["Calle Falsa", "28080"],
    removedLabels: ["DNI ficticio", "NIE ficticio", "pasaporte ficticio", "teléfono"],
    kept: [],
  },
];

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const compact = (value: string): string => value.replace(/\s+/g, "");

/** The one supported DOCX read-back normalization (same seam as REC-05). */
function docxCanonicalText(raw: string): string {
  expect(raw.endsWith("\n\n")).toBe(true);
  return raw.slice(0, -2).split("\n\n").join("\n");
}

const nodeRequire = createRequire(__filename);
type SheetJs = {
  read(
    data: Uint8Array,
    options: { type: "array" }
  ): {
    SheetNames: readonly string[];
    Sheets: Readonly<Record<string, unknown>>;
  };
  utils: { sheet_to_json(sheet: unknown, options: { header: 1 }): unknown[][] };
};
// The governed same-origin SheetJS bundle, used only to read real XLSX bytes.
const SHEETJS = nodeRequire("../lib/xlsx.full.min.js") as SheetJs;

async function choosePolicy(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "Elegir política" }).click();
  await page.getByRole("radio", { name: new RegExp(`^${escapeRegExp(label)}`) }).click();
  await page.getByRole("button", { name: "Usar esta política" }).click();
}

/** Decide every pending finding of the active review workspace through the UI. */
async function decideAllPending(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Pendientes", exact: true }).click();
  const progress = page.getByRole("status", { name: "Progreso de la revisión", exact: true });
  const pending = progress.locator('dt:text-is("Pendientes:") + dd');
  for (let guard = 0; guard < 40; guard += 1) {
    if ((await pending.innerText()).trim() === "0") break;
    await page
      .getByRole("list", { name: "Hallazgos", exact: true })
      .getByRole("button")
      .first()
      .click();
    const accept = page.getByRole("button", { name: "Aceptar propuesta", exact: true });
    if (await accept.isEnabled()) {
      await accept.click();
    } else {
      // No fixture finding requires keeping an identifier; a keep would make
      // the gate fail-closed by design.
      await page.getByRole("button", { name: "Conservar original", exact: true }).click();
      await page.getByRole("button", { name: "Sí, conservar original" }).click();
    }
  }
  await expect(pending).toHaveText("0");
}

/** Assert the ratified Safe properties of one decomposed text. */
function expectSafeText(text: string, source: TextCase, artifact: string): void {
  const context = `${source.id} ${artifact}`;
  for (const value of source.protectedValues) {
    expect(text, `${context}: prohibited identifier ${value}`).not.toContain(value);
    expect(
      compact(text),
      `${context}: prohibited identifier with synthesized spaces ${value}`
    ).not.toContain(compact(value));
  }
  for (const value of source.absent) {
    expect(text, `${context}: source-only value ${value}`).not.toContain(value);
  }
  for (const label of source.removedLabels) {
    // T3: narrative deletion defaults to XXX. A retained label must identify
    // exactly the removed value, never an empty field or a surviving original.
    expect(text, `${context}: labelled deletion ${label}`).toMatch(
      new RegExp(escapeRegExp(label) + "[ \\t]*:?[ \\t]+XXX(?=$|[.;\\r\\n])", "u")
    );
  }
  expect(text, `${context}: empty labelled field residue`).not.toMatch(EMPTY_LABEL_RESIDUE);
  expect(text, `${context}: clinical witness`).toContain(CLINICAL_WITNESS);
  for (const kept of source.kept) {
    expect(text, `${context}: kept fact ${kept}`).toContain(kept);
  }
  expect(text, `${context}: audit material in Safe`).not.toContain("CONFIDENTIAL");
  expect(text, `${context}: audit material in Safe`).not.toContain("INTERNAL AUDIT ARTIFACT");
}

/** Read a real downloaded DOCX through the product's own Mammoth seam. */
async function readDocx(bytes: Uint8Array): Promise<string> {
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const { value } = await (
    await import("mammoth")
  ).extractRawText({
    arrayBuffer,
    buffer: Buffer.from(bytes),
  });
  return docxCanonicalText(value);
}

async function download(
  page: Page,
  name: string
): Promise<{ bytes: Uint8Array; filename: string }> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name }).click(),
  ]);
  return {
    bytes: new Uint8Array(fs.readFileSync((await download.path())!)),
    filename: download.suggestedFilename(),
  };
}

/** Create one document job through the real entry and review controls. */
async function createDocumentJob(page: Page, file: string, policy: PolicyCase): Promise<void> {
  await page.goto("/");
  await choosePolicy(page, policy.label);
  await selectFiles(page, path.resolve(RCC_DIR, file));
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await expect(page.getByRole("region", { name: "Espacio de revisión" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Política de privacidad:" })).toHaveValue(
    policy.id
  );
  await openDetailedReview(page);
}

// ---------------------------------------------------------------------------
// F-020 / F-034 / F-030 · four policies · TXT, DOCX and PDF artifacts
// ---------------------------------------------------------------------------

for (const policy of POLICIES) {
  for (const source of TEXT_CASES) {
    test(`${source.id} · ${policy.label}: identifiers removed and clinical witness intact in TXT/DOCX/PDF`, async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await createDocumentJob(page, source.file, policy);

      // The protected values are real review findings, not a gate illusion.
      const findings = page
        .getByRole("list", { name: "Hallazgos", exact: true })
        .getByRole("button");
      for (const value of source.protectedValues) {
        await expect(
          findings.filter({ hasText: new RegExp(escapeRegExp(value)) }).first()
        ).toBeVisible();
      }
      await decideAllPending(page);
      await expect(page.getByRole("status", { name: "Progreso de la revisión" })).toContainText(
        "Todas las decisiones obligatorias completadas: sí"
      );

      // Gate authorizes the output; no blocker remains.
      await openPrivacyGate(page);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await page.getByRole("button", { name: "Ir al resultado" }).click();
      await expect(
        page.getByRole("heading", { level: 2, name: "Tu información preparada" })
      ).toBeVisible();
      await expect(page.locator("[data-result-state]")).toHaveAttribute(
        "data-result-state",
        "ready"
      );

      const txt = await download(page, "Descargar como TXT (.txt)");
      expect(txt.filename).toBe("texto-preparado.txt");
      const safe = new TextDecoder().decode(txt.bytes);
      expectSafeText(safe, source, "TXT");

      const docx = await download(page, "Descargar documento preparado (.docx)");
      expect(docx.filename).toBe("texto-preparado.docx");
      const docxText = await readDocx(docx.bytes);
      expect(docxText).toBe(safe);
      expectSafeText(docxText, source, "DOCX");

      await expect(page.getByRole("button", { name: "Descargar como PDF (.pdf)" })).toBeEnabled();
      const pdf = await download(page, "Descargar como PDF (.pdf)");
      expect(pdf.filename).toBe("texto-preparado.pdf");
      const pdfText = readableText(await extractPdfText(pdf.bytes));
      expect(pdfText).toBe(readableText(safe));
      expectSafeText(pdfText, source, "PDF");
    });
  }
}

// ---------------------------------------------------------------------------
// F-020 / F-034 / F-030 · document batch: Safe summary + one Safe PDF each
// ---------------------------------------------------------------------------

test("document batch of the three auditor cases keeps every document Safe and identified by ordinal only", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const strict = POLICIES.find((policy) => policy.id === "strict")!;
  await page.goto("/");
  await choosePolicy(page, strict.label);
  await selectFiles(
    page,
    TEXT_CASES.map((source) => path.join(RCC_DIR, source.file))
  );
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await expect(page.getByRole("region", { name: "Espacio de revisión" })).toBeVisible();

  const docList = page.getByRole("list", { name: "Estado de los documentos del lote" });
  const filters = page.getByRole("group", { name: "Filtrar documentos del lote" });
  await filters.getByRole("button", { name: /^Todos \(/ }).click();
  for (const source of TEXT_CASES) {
    const item = docList.getByRole("button", { name: new RegExp(escapeRegExp(source.file)) });
    await item.click();
    const findings = page.getByRole("list", { name: "Hallazgos", exact: true }).getByRole("button");
    for (const value of source.protectedValues) {
      await expect(
        findings.filter({ hasText: new RegExp(escapeRegExp(value)) }).first()
      ).toBeVisible();
    }
    await decideAllPending(page);
    await expect(docList.filter({ hasText: source.file })).toContainText("Completado");
  }
  await expect(filters.getByRole("button", { name: /^Listos \(3\)/ })).toBeVisible();

  await openPrivacyGate(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Ir al resultado" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Resultado" })).toBeVisible();
  await expect(page.locator("[data-result-state]")).toHaveAttribute("data-result-state", "ready");

  const summary = await download(page, "Descargar inventario del lote (.csv)");
  expect(summary.filename).toBe("resumen-lote-seguro.csv");
  const summaryCsv = new TextDecoder().decode(summary.bytes);
  expect(summaryCsv.split("\n")).toEqual([
    "indice_lote,estado,disposicion",
    "1,completado,",
    "2,completado,",
    "3,completado,",
  ]);
  for (const source of TEXT_CASES) {
    for (const value of [...source.protectedValues, ...source.absent]) {
      expect(summaryCsv).not.toContain(value);
    }
    expect(summaryCsv).not.toContain(source.file);
  }

  const zip = await download(page, "Descargar documentos seguros (.zip)");
  expect(zip.filename).toBe("lote-documentos-seguros.zip");
  const archive = await JSZip.loadAsync(zip.bytes);
  const entries = Object.keys(archive.files).sort();
  expect(entries).toEqual([
    "documento-seguro-01.pdf",
    "documento-seguro-02.pdf",
    "documento-seguro-03.pdf",
  ]);
  const prepared: string[] = [];
  for (const entry of entries) {
    const text = readableText(await extractPdfText(await archive.files[entry].async("uint8array")));
    prepared.push(text);
    expect(text).toContain(CLINICAL_WITNESS);
    expect(text).not.toContain("CONFIDENTIAL");
    for (const source of TEXT_CASES) {
      for (const value of [...source.protectedValues, ...source.absent]) {
        expect(compact(text)).not.toContain(compact(value));
      }
    }
  }
  // Ordinal bodies are the real per-document Safe payloads (not swapped).
  expect(prepared[1]).toContain("Mismo domicilio.");
  expect(prepared[2]).toContain("dirección");
  expect(prepared[0]).not.toContain("Mismo domicilio.");
  expect(prepared[0]).not.toContain("dirección");
});

// ---------------------------------------------------------------------------
// F-020 / F-034 / F-030 · free-text cells inside a structured job
// ---------------------------------------------------------------------------

// Finishing a cell automatically selects the next pending cell. Its counter
// belongs to that new cell, so check the global pending count after both.
async function acceptCellProposals(page: Page, row: number): Promise<void> {
  const cell = page.getByRole("button", { name: new RegExp(`Notas, fila ${row}`) });
  await expect(cell).toHaveAttribute("aria-current", "true");
  const progress = page.getByRole("status", { name: "Progreso de la revisión", exact: true });
  const pending = progress.locator('dt:text-is("Pendientes:") + dd');
  const count = Number(await pending.innerText());
  expect(count).toBeGreaterThan(0);
  for (let remaining = count; remaining > 0; remaining -= 1) {
    await expect(cell).toHaveAttribute("aria-current", "true");
    await expect(pending).toHaveText(String(remaining));
    await page.getByRole("button", { name: "Aceptar propuesta", exact: true }).click();
  }
}

test("structured free-text cells remove qualified identifiers and empty label residue in the Safe CSV/XLSX", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const cellsCsv = path.join(RCC_DIR, "cells-identifiers.csv");
  await page.goto("/");
  await choosePolicy(page, "Estricta");
  await selectFiles(page, cellsCsv);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(path.basename(cellsCsv));
  await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");
  const advanced = page.getByText("Revisión avanzada", { exact: true });
  if (
    !(await page.getByRole("table", { name: "Lista de clasificación de columnas" }).isVisible())
  ) {
    await advanced.click();
  }
  const row = (header: string) =>
    page
      .getByRole("table", { name: "Lista de clasificación de columnas" })
      .locator("tbody tr")
      .filter({ has: page.getByRole("button", { name: header }) });
  await row("Notas").getByRole("button", { name: "Notas" }).click();
  await page.getByLabel("Acción del revisor para Notas").selectOption("process-as-text");
  await expect(
    page.getByRole("status", { name: "Datos de la configuración estructurada" })
  ).toContainText("Columnas que requieren revisión: 0");

  await page.getByRole("button", { name: "Continuar a la revisión" }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  const progress = page.getByRole("status", {
    name: "Progreso de la revisión de texto libre",
  });
  await expect(progress).toContainText("Celdas: 2");

  const cellValues: readonly (readonly string[])[] = [
    ["88-112233", "4600012345"],
    ["00000000T", "X0000000T", "PAS-FICT-0001234", "600123456"],
  ];
  for (let index = 0; index < cellValues.length; index += 1) {
    const values = cellValues[index];
    await expect(page.getByRole("button", { name: new RegExp(`Notas, fila ${index + 1}`) })).toHaveAttribute("aria-current", "true");
    const findings = page.getByRole("list", { name: "Hallazgos", exact: true }).getByRole("button");
    for (const value of values) {
      await expect(
        findings.filter({ hasText: new RegExp(escapeRegExp(value)) }).first()
      ).toBeVisible();
    }
    await acceptCellProposals(page, index + 1);
  }
  await expect(progress).toContainText("Decisiones pendientes: 0");
  await expect(progress).toContainText("Revisión de texto libre preparada: Sí");

  await openPrivacyGate(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Ir al resultado" }).click();

  const safeCsv = await download(page, "Descargar salida estructurada segura (.csv)");
  const csvRows = parseCsv(new TextDecoder().decode(safeCsv.bytes), {
    skip_empty_lines: true,
  }) as string[][];
  expect(csvRows[0]).toEqual(["ID_ESTUDIO", "Visita_Num", "Notas"]);
  expect(csvRows).toHaveLength(3);
  const notes = csvRows.slice(1).map((cells) => cells[2]);
  for (const note of notes) {
    expect(note).toContain(CLINICAL_WITNESS);
    for (const source of TEXT_CASES) {
      for (const value of [...source.protectedValues, ...source.absent]) {
        expect(note).not.toContain(value);
      }
      for (const label of source.removedLabels) expect(note).not.toContain(label);
    }
    expect(note).not.toMatch(EMPTY_LABEL_RESIDUE);
  }
  const csvText = csvRows.flat().join("\n");
  for (const leaked of ["Ana Ficticia Uno", "Beto Ficticio Dos", "1001", "2002"]) {
    expect(csvText).not.toContain(leaked);
  }

  // The real XLSX artifact carries the same Safe Data grid as the CSV.
  const safeXlsx = await download(page, "Descargar salida estructurada segura (.xlsx)");
  const workbook = SHEETJS.read(safeXlsx.bytes, { type: "array" });
  expect(workbook.SheetNames[0]).toBe("Data");
  const xlsxRows = (
    SHEETJS.utils.sheet_to_json(workbook.Sheets.Data as unknown, {
      header: 1,
    }) as unknown[][]
  ).map((cells) => cells.map((cell) => String(cell ?? "")));
  expect(xlsxRows).toEqual(csvRows.map((cells) => cells.map((cell) => String(cell))));
});

// ---------------------------------------------------------------------------
// D06/O03 · incompatible names under one selected study key block every output
// ---------------------------------------------------------------------------

for (const policy of POLICIES) {
  test(`D06/O03 · ${policy.label}: incompatible names under one NHC block the output with zero downloads`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    let downloads = 0;
    page.on("download", () => {
      downloads += 1;
    });
    const conflict = path.join(RCC_DIR, "o03-conflict.csv");
    await page.goto("/");
    await choosePolicy(page, policy.label);
    await selectFiles(page, conflict);
    await page.getByRole("button", { name: "Crear trabajo" }).click();
    await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(path.basename(conflict));
    await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");

    // The name column is removed from the output; the conflict must survive it.
    const advanced = page.getByText("Revisión avanzada", { exact: true });
    if (
      !(await page.getByRole("table", { name: "Lista de clasificación de columnas" }).isVisible())
    ) {
      await advanced.click();
    }
    const nameRow = page
      .getByRole("table", { name: "Lista de clasificación de columnas" })
      .locator("tbody tr")
      .filter({ has: page.getByRole("button", { name: "Nombre" }) });
    await expect(nameRow).toContainText("Eliminar");
    await expect(nameRow).toContainText("Sin pendientes");
    const reasons = page.getByRole("alert", {
      name: "Motivos de bloqueo de la exportación estructurada",
    });
    await expect(reasons).toContainText(/Conflicto de identidad/);
    // Static diagnostic: never the original values that caused the conflict.
    await expect(reasons).not.toContainText("Ana Ficticia Uno");
    await expect(reasons).not.toContainText("Beto Ficticio Dos");
    await expect(reasons).not.toContainText("1001");

    await openPrivacyGate(page);
    const gate = page.locator("main");
    await expect(gate).toContainText(/necesita atención/i);
    await expect(gate).toContainText("Salida segura:");
    await expect(gate).toContainText("No preparada");
    await expect(gate).toContainText("Auditoría confidencial:");
    await expect(gate).toContainText("No disponible");
    // The removed Name column is explicit in the gate facts and still blocks.
    await expect(gate).toContainText("Nombre: Eliminar");
    const toResult = page.getByRole("button", { name: "Ir al resultado" });
    await expect(toResult).toBeDisabled();
    await expect(page.getByRole("button", { name: /^Descargar/ })).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(downloads).toBe(0);
  });
}

test("D06/O03 · legitimate visits share a study ID and homonyms with different NHC keep distinct IDs in CSV and XLSX", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const visits = path.join(RCC_DIR, "o03-visits-homonyms.csv");
  await page.goto("/");
  await choosePolicy(page, "Estricta");
  await selectFiles(page, visits);
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(path.basename(visits));
  await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");
  await expect(
    page.getByRole("alert", { name: "Motivos de bloqueo de la exportación estructurada" })
  ).toHaveCount(0);
  await expect(
    page.getByRole("status", { name: "Datos de la configuración estructurada" })
  ).toContainText("Exportación estructurada preparada: Sí");

  await openPrivacyGate(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Ir al resultado" }).click();

  const safeCsv = await download(page, "Descargar salida estructurada segura (.csv)");
  const csvRows = parseCsv(new TextDecoder().decode(safeCsv.bytes), {
    skip_empty_lines: true,
  }) as string[][];
  expect(csvRows).toEqual([
    ["ID_ESTUDIO", "Visita_Num", "Prueba_PCR"],
    ["PAC_001", "1", "2"],
    ["PAC_001", "2", "3"],
    ["PAC_002", "1", "4"],
  ]);
  const csvText = csvRows.flat().join("\n");
  for (const leaked of ["Ana Ficticia Uno", "1001", "2002"]) {
    expect(csvText).not.toContain(leaked);
  }

  const safeXlsx = await download(page, "Descargar salida estructurada segura (.xlsx)");
  const workbook = SHEETJS.read(safeXlsx.bytes, { type: "array" });
  expect(workbook.SheetNames[0]).toBe("Data");
  const xlsxRows = (
    SHEETJS.utils.sheet_to_json(workbook.Sheets.Data as unknown, {
      header: 1,
    }) as unknown[][]
  ).map((cells) => cells.map((cell) => String(cell ?? "")));
  expect(xlsxRows).toEqual(csvRows);
});

// RC-D: independent auditor witnesses, real exported artifacts in all policies.
const RCD_CASES = [
  { file: "RCC-CIP-03.txt", absent: ["5918273640"], kept: ["No refiere dolor."], noVisit: true },
  {
    file: "C1-T501.txt",
    absent: ["María Fernanda López Ruiz", "14/02/1975"],
    kept: [
      "Nacida el",
      "Diagnóstico: asma bronquial.",
      "Sin fiebre.",
      "Budesonida 200 mcg cada 12 horas.",
    ],
    noVisit: true,
  },
  {
    file: "C1-T109.txt",
    absent: ["03/02/2024", "09/02/2024"],
    kept: ["Ingreso", "Alta", "Diagnóstico: asma.", "Sin fiebre."],
    noVisit: true,
  },
  {
    file: "C1-T110.txt",
    absent: ["CENTRO_C1-T110", "MED_C1-T110"],
    kept: ["Diagnóstico: asma.", "Sin fiebre.", "Budesonida 200 mcg cada 12 horas."],
    noVisit: true,
  },
  {
    file: "C1-T111.txt",
    absent: ["CLIN_C1-T111"],
    kept: ["identidad no confirmada.", "Diagnóstico: asma.", "Sin fiebre."],
    noVisit: true,
  },
  {
    file: "C1-T108.txt",
    absent: ["14/02/1975", "19/11/2026"],
    kept: ["Visita", "Diagnóstico: asma.", "Sin fiebre."],
    noVisit: false,
  },
] as const;
for (const policy of POLICIES) {
  for (const witness of RCD_CASES) {
    test(`RC-D ${witness.file} · ${policy.label} · downloaded Safe artifacts`, async ({ page }) => {
      test.setTimeout(120_000);
      await createDocumentJob(page, "../rcd/" + witness.file, policy);
      await decideAllPending(page);
      await openPrivacyGate(page);
      await expect(page.getByRole("alert")).toHaveCount(0);
      await page.getByRole("button", { name: "Ir al resultado" }).click();
      await expect(page.locator("[data-result-state]")).toHaveAttribute(
        "data-result-state",
        "ready"
      );
      const txt = await download(page, "Descargar como TXT (.txt)");
      const safe = new TextDecoder().decode(txt.bytes);
      const docx = await download(page, "Descargar documento preparado (.docx)");
      const docxText = await readDocx(docx.bytes);
      expect(docxText).toBe(safe);
      const pdf = await download(page, "Descargar como PDF (.pdf)");
      const pdfText = readableText(await extractPdfText(pdf.bytes));
      expect(pdfText).toBe(readableText(safe));
      for (const text of [safe, docxText, pdfText]) {
        for (const marker of witness.absent) expect(compact(text)).not.toContain(compact(marker));
        for (const marker of witness.kept) expect(text).toContain(marker);
        if (witness.noVisit) expect(text).not.toMatch(/Visita\s+\d/i);
        expect(text).not.toMatch(/Visita\s+Visita|(?:hace|en)\s+1\s+(?:semanas|meses|años)\b/i);
      }
    });
  }
}

test("RC-D new identifiers and event roles in real CSV/XLSX free-text cells", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await choosePolicy(page, "Estricta");
  await selectFiles(page, path.resolve(RCC_DIR, "../rcd/cells-residual.csv"));
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  await page.getByLabel("Columna de identificación del paciente").selectOption("NHC");
  const classification = page.getByRole("table", { name: "Lista de clasificación de columnas" });
  if (!(await classification.isVisible()))
    await page.getByText("Revisión avanzada", { exact: true }).click();
  await classification.getByRole("button", { name: "Notas", exact: true }).click();
  await page.getByLabel("Acción del revisor para Notas").selectOption("process-as-text");
  await expect(
    page.getByRole("status", { name: "Datos de la configuración estructurada" })
  ).toContainText("Columnas que requieren revisión: 0");
  await page.getByRole("button", { name: "Continuar a la revisión" }).click();
  await page.getByRole("button", { name: "Procesar celdas de texto libre" }).click();
  const progress = page.getByRole("status", { name: "Progreso de la revisión de texto libre" });
  await expect(progress).toContainText("Celdas: 2");
  for (const i of [1, 2]) {
    await acceptCellProposals(page, i);
  }
  await expect(progress).toContainText("Decisiones pendientes: 0");
  await expect(progress).toContainText("Revisión de texto libre preparada: Sí");
  await openPrivacyGate(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Ir al resultado" }).click();
  const csv = await download(page, "Descargar salida estructurada segura (.csv)");
  const rows = parseCsv(new TextDecoder().decode(csv.bytes), {
    skip_empty_lines: true,
  }) as string[][];
  expect(rows).toHaveLength(3);
  const col = rows[0].indexOf("Notas");
  expect(col).toBeGreaterThanOrEqual(0);
  const [first, second] = rows.slice(1).map((r) => r[col]);
  for (const marker of [
    "5918273640",
    "03/02/2024",
    "09/02/2024",
    "CENTRO_C1-T110",
    "MED_C1-T110",
    "CLIN_C1-T111",
  ])
    expect(first + " " + second).not.toContain(marker);
  for (const marker of ["Ingreso", "Alta", "Sin fiebre.", "No refiere dolor."])
    expect(first).toContain(marker);
  expect(first).not.toMatch(/Visita\s+\d/i);
  expect(second).toContain("identidad no confirmada.");
  expect(second).toContain("Sin fiebre.");
  const xlsx = await download(page, "Descargar salida estructurada segura (.xlsx)");
  const workbook = SHEETJS.read(xlsx.bytes, { type: "array" });
  expect(
    SHEETJS.utils
      .sheet_to_json(workbook.Sheets.Data, { header: 1 })
      .map((r) => r.map((c) => String(c ?? "")))
  ).toEqual(rows);
});

test("RC-D new privacy witnesses in a real document batch", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await choosePolicy(page, "Estricta");
  const cases = RCD_CASES.filter((w) =>
    ["RCC-CIP-03.txt", "C1-T109.txt", "C1-T110.txt"].includes(w.file)
  );
  await selectFiles(
    page,
    cases.map((w) => path.resolve(RCC_DIR, "../rcd", w.file))
  );
  await page.getByRole("button", { name: "Crear trabajo" }).click();
  const list = page.getByRole("list", { name: "Estado de los documentos del lote" });
  await page
    .getByRole("group", { name: "Filtrar documentos del lote" })
    .getByRole("button", { name: /^Todos \(/ })
    .click();
  for (const witness of cases) {
    await list.getByRole("button", { name: new RegExp(escapeRegExp(witness.file)) }).click();
    await decideAllPending(page);
    await expect(list.filter({ hasText: witness.file })).toContainText("Completado");
  }
  await openPrivacyGate(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Ir al resultado" }).click();
  const summary = await download(page, "Descargar inventario del lote (.csv)");
  const summaryText = new TextDecoder().decode(summary.bytes);
  expect(summaryText.split("\n")).toHaveLength(4);
  const zip = await download(page, "Descargar documentos seguros (.zip)");
  const archive = await JSZip.loadAsync(zip.bytes);
  const entries = Object.keys(archive.files).sort();
  expect(entries).toEqual([
    "documento-seguro-01.pdf",
    "documento-seguro-02.pdf",
    "documento-seguro-03.pdf",
  ]);
  for (let i = 0; i < entries.length; i++) {
    const text = readableText(
      await extractPdfText(await archive.files[entries[i]].async("uint8array"))
    );
    for (const marker of cases[i].absent) {
      expect(compact(text)).not.toContain(compact(marker));
      expect(summaryText).not.toContain(marker);
    }
    for (const marker of cases[i].kept) expect(text).toContain(marker);
    expect(text).not.toMatch(/Visita\s+\d/i);
  }
});

test("RC-D patched Mammoth imports a real synthetic DOCX and preserves clinical facts", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const strict = POLICIES.find((p) => p.id === "strict")!;
  await createDocumentJob(page, "../rcd/C1-T110.docx", strict);
  const findings = page.getByRole("list", { name: "Hallazgos", exact: true }).getByRole("button");
  for (const marker of ["CENTRO_C1-T110", "MED_C1-T110"]) {
    await expect(findings.filter({ hasText: marker }).first()).toBeVisible();
  }
  await decideAllPending(page);
  await openPrivacyGate(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Ir al resultado" }).click();
  const txt = await download(page, "Descargar como TXT (.txt)");
  const safe = new TextDecoder().decode(txt.bytes);
  expect(safe).not.toContain("CENTRO_C1-T110");
  expect(safe).not.toContain("MED_C1-T110");
  expect(safe).toContain(
    "Diagnóstico: asma. Sin fiebre. Budesonida 200 mcg cada 12 horas. Hb 12,4 g/dL."
  );
  const docx = await download(page, "Descargar documento preparado (.docx)");
  expect(await readDocx(docx.bytes)).toBe(safe);
});
