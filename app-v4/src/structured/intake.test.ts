import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";

import type { SourceFileLike } from "../input/extracted-source";
import { MAX_SUPPORTED_TEXT_LENGTH, oversizeInputFor } from "../engine/input-limits";
import { readStructuredFile, readStructuredSheet } from "./intake";
import { resetXlsxLoaderForTests, type XlsxCell, type XlsxLib } from "./xlsx-loader";

/**
 * T20 #24 intake oracles (SPEC §8/§9). The workbook fixtures are authored with
 * the REAL governed SheetJS bundle (`lib/xlsx.full.min.js`), exactly like the
 * T18 adapter tests. All data is synthetic; no real PHI anywhere.
 */

const repoLibPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "lib",
  "xlsx.full.min.js"
);

type XlsxAuthoringLib = XlsxLib & {
  write(workbook: unknown, options: { type: "array"; bookType: "xlsx" | "biff8" }): ArrayBuffer;
  utils: XlsxLib["utils"] & {
    book_new(): Record<string, unknown>;
    book_append_sheet(workbook: Record<string, unknown>, sheet: unknown, name: string): void;
    aoa_to_sheet(
      rows: readonly (string | number | null)[][]
    ): Record<string, XlsxCell | string | undefined>;
  };
};

function loadGovernedSheetJs(): XlsxAuthoringLib {
  const code = fs.readFileSync(repoLibPath, "utf8");
  const context: Record<string, unknown> = { window: {}, console };
  vm.createContext(context);
  vm.runInContext(`${code}\n;this.__loaded = window.XLSX;`, context);
  const lib = context.__loaded as XlsxAuthoringLib;
  if (!lib || typeof lib.read !== "function") {
    throw new Error("Governed SheetJS bundle did not load in the test sandbox.");
  }
  return lib;
}

const XLSX = loadGovernedSheetJs();

afterEach(() => {
  delete window.XLSX;
  resetXlsxLoaderForTests();
});

function textFile(name: string, text: string): SourceFileLike {
  // Byte-first double (RC-B 01, F-002): the adapters decode BYTES, so a
  // text-only double would bypass the shared encoding authority entirely.
  const bytes = new TextEncoder().encode(text);
  return { name, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer };
}

function byteFile(name: string, bytes: Uint8Array): SourceFileLike {
  return { name, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer };
}

it("RC-B 01 F-002: the CSV intake refuses a CP1252 file instead of substituting characters", async () => {
  // "id,nombre\n1,José" with 0xE9 for the accented vowel: valid CP1252, invalid
  // UTF-8. Some other byte of the file is fine, so a non-fatal decode would
  // succeed and hand over "Jos�" as if it were complete clinical content.
  const bytes = new Uint8Array([
    0x69, 0x64, 0x2c, 0x6e, 0x6f, 0x6d, 0x62, 0x72, 0x65, 0x0a, 0x31, 0x2c, 0x4a, 0x6f, 0x73, 0xe9,
  ]);
  const outcome = await readStructuredFile(byteFile("legacy-cp1252.csv", bytes));
  expect(outcome.status).toBe("failed");
  if (outcome.status === "failed") {
    expect(outcome.code).toBe("unsupported-encoding");
    expect(outcome.message).toMatch(/UTF-8/);
  }
  expect(JSON.stringify(outcome)).not.toContain("\uFFFD");
});

it("RC-B 01 F-002: the CSV intake decodes UTF-8 with accents and clinical codes exactly", async () => {
  const note = "Diagnóstico: hipertensión arterial; TA 140/90, HbA1c 7,2 %";
  const outcome = await readStructuredFile(textFile("utf8.csv", `id,nota\nSYN-001,"${note}"`));
  expect(outcome).toEqual({
    status: "parsed",
    grid: { headers: ["id", "nota"], rows: [["SYN-001", note]] },
  });
});

it("REC-12 STRUCT-003: the public CSV intake selects the header separator, not note punctuation", async () => {
  const comma = await readStructuredFile(
    textFile("synthetic-comma.csv", "id,nota\nSYN-001,observación; control; revisión; consulta")
  );
  expect(comma).toEqual({
    status: "parsed",
    grid: {
      headers: ["id", "nota"],
      rows: [["SYN-001", "observación; control; revisión; consulta"]],
    },
  });
  const semi = await readStructuredFile(
    textFile("synthetic-semicolon.csv", "id;nota\nSYN-002;TA, FC, IMC, HbA1c, glucosa")
  );
  expect(semi).toEqual({
    status: "parsed",
    grid: {
      headers: ["id", "nota"],
      rows: [["SYN-002", "TA, FC, IMC, HbA1c, glucosa"]],
    },
  });
});

function bytesFile(name: string, bytes: ArrayBuffer): SourceFileLike {
  return { name, arrayBuffer: async () => bytes };
}

function buildWorkbookBytes(): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([["Decoy"], ["primera-hoja"]]),
    "Portada"
  );
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ["NHC", "Nombre", "Diagnostico"],
      ["00123", "Ana", "Gripe A"],
      ["00456", "Luis", "Fractura"],
    ]),
    "DatosClinicos"
  );
  return XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

/** XLSX cells are capped at 32767 characters; distribute large text across rows. */
const XLSX_CELL_MAX = 32767;

function stringRowsTotaling(targetLength: number): string[][] {
  if (targetLength < 0) throw new Error("Negative target length.");
  const rows: string[][] = [];
  let remaining = targetLength;
  while (remaining > XLSX_CELL_MAX) {
    rows.push(["a".repeat(XLSX_CELL_MAX)]);
    remaining -= XLSX_CELL_MAX;
  }
  rows.push(["a".repeat(remaining)]);
  return rows;
}

describe("readStructuredFile — CSV through the consolidated parser", () => {
  it("parses a CSV file into a normalized grid", async () => {
    const outcome = await readStructuredFile(
      textFile("labs.csv", "NHC,Nombre,Diagnostico\n00123,Ana,Gripe A\n00456,Luis,Fractura")
    );
    expect(outcome.status).toBe("parsed");
    if (outcome.status !== "parsed") return;
    expect(outcome.grid.headers).toEqual(["NHC", "Nombre", "Diagnostico"]);
    expect(outcome.grid.rows).toEqual([
      ["00123", "Ana", "Gripe A"],
      ["00456", "Luis", "Fractura"],
    ]);
  });

  it("preserves quoted multiline CSV fields (single parser authority)", async () => {
    const outcome = await readStructuredFile(
      textFile("labs.csv", 'id,nota\n1,"linea uno\nlinea dos"')
    );
    expect(outcome.status).toBe("parsed");
    if (outcome.status !== "parsed") return;
    expect(outcome.grid.rows[0][1]).toBe("linea uno\nlinea dos");
  });

  it("fails closed with the typed parser error for empty or malformed CSV", async () => {
    const empty = await readStructuredFile(textFile("empty.csv", ""));
    expect(empty).toEqual({ status: "failed", code: "csv-empty", message: expect.any(String) });
    const malformed = await readStructuredFile(textFile("bad.csv", 'a,b\n1,"unterminated'));
    expect(malformed.status).toBe("failed");
    if (malformed.status !== "failed") return;
    expect(malformed.code).toBe("csv-unterminated-quote");
  });

  it("fails closed for an unsupported structured extension", async () => {
    const outcome = await readStructuredFile(textFile("data.json", "{}"));
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.code).toBe("unsupported-format");
  });
});

describe("readStructuredFile — workbook sheet selection (SPEC §9)", () => {
  it("reads genuine BIFF8 .xls workbook bytes, not only the advertised extension", async () => {
    window.XLSX = XLSX;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["NHC", "Diagnostico", "Edad_Num"],
        ["SINT-001", "Gripe A", 34],
      ]),
      "Datos"
    );
    const bytes = XLSX.write(wb, { type: "array", bookType: "biff8" });
    const outcome = await readStructuredFile(bytesFile("hospital.xls", bytes));
    expect(outcome.status).toBe("parsed");
    if (outcome.status !== "parsed") return;
    expect(outcome.grid.headers).toEqual(["NHC", "Diagnostico", "Edad_Num"]);
    expect(outcome.grid.rows).toEqual([["SINT-001", "Gripe A", 34]]);
  });

  it("requests an explicit sheet for a multi-sheet workbook", async () => {
    window.XLSX = XLSX;
    const outcome = await readStructuredFile(bytesFile("labs.xlsx", buildWorkbookBytes()));
    expect(outcome).toEqual({
      status: "sheet-required",
      sheetNames: ["Portada", "DatosClinicos"],
    });
  });

  it("blocks on header-row-required for an ambiguous sheet, then parses the explicitly selected header row", async () => {
    window.XLSX = XLSX;
    const bytes = buildWorkbookBytes();
    // REC-04 WU-A (D-022): every row of DatosClinicos is all-text with 3+
    // cells, so the bounded detector is genuinely ambiguous and must block
    // instead of silently assuming the first row.
    const blocked = await readStructuredSheet(bytesFile("labs.xlsx", bytes), "DatosClinicos");
    expect(blocked.status).toBe("header-row-required");
    if (blocked.status !== "header-row-required") return;
    expect(blocked.sheetName).toBe("DatosClinicos");
    expect(blocked.candidateRowIndices).toEqual([0, 1, 2]);
    expect(blocked.inspectedRowCount).toBe(3);

    const outcome = await readStructuredSheet(bytesFile("labs.xlsx", bytes), "DatosClinicos", 0);
    expect(outcome.status).toBe("parsed");
    if (outcome.status !== "parsed") return;
    expect(outcome.grid.headers).toEqual(["NHC", "Nombre", "Diagnostico"]);
    expect(outcome.grid.rows).toHaveLength(2);
  });

  it("fails typed for an invalid explicit header-row selection", async () => {
    window.XLSX = XLSX;
    const outcome = await readStructuredSheet(
      bytesFile("labs.xlsx", buildWorkbookBytes()),
      "DatosClinicos",
      7
    );
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.code).toBe("invalid-header-row");
  });

  it("fails closed with available sheet names when the selection is unknown", async () => {
    window.XLSX = XLSX;
    const outcome = await readStructuredSheet(
      bytesFile("labs.xlsx", buildWorkbookBytes()),
      "NoExiste"
    );
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.code).toBe("sheet-not-found");
    expect(outcome.message).toContain("Portada");
  });
});

describe("readStructuredFile/readStructuredSheet — supported-size authority (STRUCT-012, issue #43 A1)", () => {
  const MAX = MAX_SUPPORTED_TEXT_LENGTH;

  it("refuses an oversize CSV before parsing, with the shared typed failure and the common message verbatim", async () => {
    // Planted over-limit fixture: a valid, parseable CSV whose decoded text is
    // above the common supported-size authority. The current implementation
    // parses it fully; the correction must refuse it with code
    // `input-too-large` and the exact shared actionability message — never a
    // truncated or apparently-successful grid.
    const text = `col\n${"a".repeat(MAX)}`;
    expect(text.length).toBe(MAX + 4);
    const outcome = await readStructuredFile(textFile("big.csv", text));
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.code).toBe("input-too-large");
    expect(outcome.message).toBe(oversizeInputFor(text)!.message);
  });

  it("still parses a CSV exactly at the supported boundary", async () => {
    const text = `col\n${"a".repeat(MAX - 4)}`;
    expect(text.length).toBe(MAX);
    const outcome = await readStructuredFile(textFile("boundary.csv", text));
    expect(outcome.status).toBe("parsed");
  });

  it("refuses an oversize workbook sheet over the accepted grid representation", async () => {
    window.XLSX = XLSX;
    // Planted over-limit fixture: one sheet whose cell text totals one code
    // unit above the limit (headers + cells are the accepted structured
    // representation). Header "col" (3) + cells (MAX - 2) = MAX + 1. Cell
    // text is spread across rows because XLSX caps one cell at 32767 chars.
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([["col"], ...stringRowsTotaling(MAX - 2)]),
      "DatosClinicos"
    );
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    // REC-04 WU-A (D-022): the single-column sheet has no header candidate,
    // so the explicit header-row path is taken; the size gate still applies
    // to the accepted representation unchanged.
    const outcome = await readStructuredSheet(bytesFile("big.xlsx", bytes), "DatosClinicos", 0);
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") return;
    expect(outcome.code).toBe("input-too-large");
    // The shared message template, built from the same authority for the
    // measured grid text length (headers + cells):
    expect(outcome.message).toBe(oversizeInputFor("x".repeat(MAX + 1))!.message);
  });

  it("refuses an oversize sheet selected through the sheet-required path", async () => {
    window.XLSX = XLSX;
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["x"], ["1"]]), "Portada");
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([["col"], ...stringRowsTotaling(MAX)]),
      "DatosClinicos"
    );
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const file = bytesFile("big.xlsx", bytes);
    const first = await readStructuredFile(file);
    expect(first.status).toBe("sheet-required");
    const second = await readStructuredSheet(file, "DatosClinicos", 0);
    expect(second.status).toBe("failed");
    if (second.status !== "failed") return;
    expect(second.code).toBe("input-too-large");
  });

  it("still parses a workbook whose grid text is exactly at the supported boundary", async () => {
    window.XLSX = XLSX;
    // Boundary: header "col" (3) + string cells (MAX - 4) + numeric cell
    // rendered as "1" (1) = MAX code units exactly.
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([["col"], ...stringRowsTotaling(MAX - 4), [1]]),
      "DatosClinicos"
    );
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const outcome = await readStructuredSheet(
      bytesFile("boundary.xlsx", bytes),
      "DatosClinicos",
      0
    );
    expect(outcome.status).toBe("parsed");
  });
});

describe("readStructuredFile/readStructuredSheet — workbook header authority (REC-04 WU-A, D-022)", () => {
  /** Single-sheet workbook: metadata rows above the real headers on row 4. */
  function buildMetadataWorkbookBytes(): ArrayBuffer {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ["Hospital General — registro de visitas", null, null],
        ["Unidad: urgencias", null, null],
        [null, null, null],
        ["NHC", "Nombre", "Edad"],
        ["00123", "Ana", 33],
        ["00456", "Luis", 41],
      ]),
      "Visitas"
    );
    return XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  }

  it("auto-resolves a single-sheet metadata-before-header workbook without asking", async () => {
    window.XLSX = XLSX;
    const outcome = await readStructuredFile(
      bytesFile("visitas.xlsx", buildMetadataWorkbookBytes())
    );
    expect(outcome.status).toBe("parsed");
    if (outcome.status !== "parsed") return;
    expect(outcome.grid.headers).toEqual(["NHC", "Nombre", "Edad"]);
    expect(outcome.grid.rows).toEqual([
      ["00123", "Ana", 33],
      ["00456", "Luis", 41],
    ]);
  });

  it("returns header-row-required for a single-sheet ambiguous workbook", async () => {
    window.XLSX = XLSX;
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet([
        ["NHC", "Nombre", "Centro"],
        ["00123", "Ana", "Centro Norte"],
        ["00456", null, null],
      ]),
      "Datos"
    );
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const outcome = await readStructuredFile(bytesFile("datos.xlsx", bytes));
    expect(outcome.status).toBe("header-row-required");
    if (outcome.status !== "header-row-required") return;
    expect(outcome.sheetName).toBe("Datos");
    expect(outcome.candidateRowIndices).toEqual([0, 1]);
    expect(outcome.inspectedRowCount).toBe(3);
  });

  it("keeps CSV first-record semantics even for metadata-heavy first rows", async () => {
    const outcome = await readStructuredFile(
      textFile("notas.csv", "informe trimestral,nota,nota\nNHC,Nombre,Edad\n00123,Ana,33")
    );
    expect(outcome.status).toBe("parsed");
    if (outcome.status !== "parsed") return;
    // CSV is unchanged: the first parsed record is the header row, even when
    // it looks metadata-heavy. Smart header recovery is XLS/XLSX only.
    expect(outcome.grid.headers).toEqual(["informe trimestral", "nota", "nota"]);
    expect(outcome.grid.rows).toEqual([
      ["NHC", "Nombre", "Edad"],
      ["00123", "Ana", "33"],
    ]);
  });
});

describe("F-009 pre-read structured budget", () => {
  it.each(["csv", "xls", "xlsx"])("refuses oversized %s before reading", async (ext) => {
    let reads = 0;
    const file = {
      name: "synthetic." + ext,
      size: 10 * 1024 * 1024 + 1,
      arrayBuffer: async () => {
        reads++;
        return new ArrayBuffer(0);
      },
    };
    const outcome = await readStructuredFile(file);
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.code).toBe("input-too-large");
    expect(reads).toBe(0);
  });
  it("refuses an oversized file on explicit sheet/header reselection", async () => {
    let reads = 0;
    const file = {
      name: "synthetic.xlsx",
      size: 10 * 1024 * 1024 + 1,
      arrayBuffer: async () => {
        reads++;
        return new ArrayBuffer(0);
      },
    };
    const outcome = await readStructuredSheet(file, "Datos", 0);
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.code).toBe("input-too-large");
    expect(reads).toBe(0);
  });
});

describe("F-009 workbook preflight before any SheetJS read", () => {
  it.each(["xlsx", "xls"] as const)(
    "refuses malformed or disguised ZIP on initial import and reselection (%s)",
    async (ext) => {
      const bytes = new Uint8Array(buildWorkbookBytes());
      const view = new DataView(bytes.buffer);
      const central = view.getUint32(bytes.length - 22 + 16, true);
      view.setUint32(central + 24, 0xffffffff, true); // unsupported ZIP64 size
      let reads = 0;
      window.XLSX = {
        ...XLSX,
        read: () => {
          reads++;
          throw Error("must not parse");
        },
      };
      const file = byteFile("synthetic." + ext, bytes);
      expect(await readStructuredFile(file)).toMatchObject({
        status: "failed",
        code: "extraction-failed",
      });
      expect(await readStructuredSheet(file, "DatosClinicos", 0)).toMatchObject({
        status: "failed",
        code: "extraction-failed",
      });
      expect(reads).toBe(0);
    }
  );
});

describe("F-009 legacy XLS container resource preflight", () => {
  it.each([
    "oversized-stream",
    "directory-cycle",
    "invalid-fat-count",
    "truncated-sector",
    "directory-link-cycle",
  ])("refuses %s before SheetJS materializes a legacy workbook", async (variant) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Dosis"], [2.5]]), "Datos");
    let bytes = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "biff8" }));
    const v = new DataView(bytes.buffer);
    const directory = v.getUint32(48, true);
    const fat = v.getUint32(76, true);
    if (variant === "oversized-stream")
      v.setUint32((directory + 1) * 512 + 2 * 128 + 120, 0x7fffffff, true);
    if (variant === "directory-link-cycle") v.setUint32((directory + 1) * 512 + 128 + 72, 1, true);
    if (variant === "directory-cycle")
      v.setUint32((fat + 1) * 512 + directory * 4, directory, true);
    if (variant === "invalid-fat-count") v.setUint32(44, 0x7fffffff, true);
    if (variant === "truncated-sector") bytes = bytes.slice(0, -1);
    let reads = 0;
    window.XLSX = {
      ...XLSX,
      read: () => {
        reads++;
        throw Error("must not parse");
      },
    };
    const file = byteFile("synthetic.xls", bytes);
    expect(await readStructuredFile(file)).toMatchObject({
      status: "failed",
      code: "extraction-failed",
    });
    expect(await readStructuredSheet(file, "Datos", 0)).toMatchObject({
      status: "failed",
      code: "extraction-failed",
    });
    expect(reads).toBe(0);
  });
});
