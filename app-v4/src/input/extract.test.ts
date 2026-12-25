/**
 * Deterministic oracles for the V4 input adapters (T06 #10). Fixtures are
 * committed synthetic bytes under ./fixtures (see fixtures/README.md); tests
 * read them from disk (test-only fs use). Every behavioral claim here has a
 * case capable of disagreeing with the implementation: exact-text successes,
 * typed failures for empty/corrupt/no-text-layer inputs, unsupported-format
 * rejections and the memory-only invariant during extraction.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { install, type NetworkMonitor } from "../testing/network-monitor";
import {
  extractDocx,
  extractFile,
  extractFromPastedText,
  extractPdf,
  extractTxt,
  hasNonTextPaintOperator,
  oversizeFailureFor,
} from "./extract";
import type { SourceFormat } from "./extracted-source";
import { loadPdfJs, PDFJS_LIB_SRC, resetPdfJsLoaderForTests, type PdfJsLib } from "./pdfjs-loader";
import {
  MAX_SUPPORTED_TEXT_LENGTH,
  OVERSIZE_INPUT_CODE,
  isTextWithinSupportedSize,
  oversizeInputFor,
} from "../engine/input-limits";

/**
 * Controllable mammoth double (QA-004). The DEFAULT delegates to the REAL
 * mammoth so the fixture/empty/corrupt DOCX tests keep exercising the real
 * adapter; a test points `impl` at a synthetic extractor to return text far
 * above the supported size without constructing a >1M-character DOCX fixture.
 */
const mammothDouble = vi.hoisted(() => ({
  impl: null as
    null | ((input: unknown) => Promise<{ value: string; messages: readonly unknown[] }>),
}));

vi.mock("mammoth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("mammoth")>();
  return {
    ...actual,
    extractRawText: (input: unknown) =>
      mammothDouble.impl ? mammothDouble.impl(input) : actual.extractRawText(input as never),
  };
});

const EXPECTED_TXT = [
  "Nota clinica sintetica de prueba para el laboratorio.",
  "Paciente: sintetico, sin datos reales.",
  "Motivo de consulta: validacion del adaptador de entrada TXT.",
].join("\n");

const EXPECTED_DOCX =
  "Nota clinica sintetica de prueba para el laboratorio.\n\n" +
  "Paciente: sintetico, sin datos reales.";
// mammoth.extractRawText emits a trailing paragraph break after the last
// paragraph; the adapter returns the raw extraction unmodified (no silent
// trimming of user content).
const EXPECTED_DOCX_RAW = EXPECTED_DOCX + "\n\n";

const EXPECTED_PDF = "Nota clinica sintetica de prueba para el laboratorio.";

// Page texts of the pdf-lib synthetic fixtures (see fixtures/generate-fixtures.mjs).
const PDF_PAGE_ONE = "Pagina uno: texto digital sintetico SYN-001.";
const PDF_PAGE_TWO = "Pagina dos: texto digital sintetico SYN-002.";
const PDF_PAGE_THREE = "Pagina tres: texto digital sintetico SYN-003.";

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

function fixtureBytes(name: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(fs.readFileSync(path.join(fixturesDir, name)));
}

function fixtureFile(name: string): File {
  return new File([fixtureBytes(name)], name);
}

/** Seed the REAL pdf.js (same version as the governed vendored asset). */
async function seedRealPdfJs(): Promise<PdfJsLib> {
  // In a browser the adapter's workerSrc (same-origin /vendor/pdf.worker.min.js)
  // is fetched by pdf.js itself. In the jsdom/Node test environment pdf.js runs
  // a fake worker on the main thread instead, so the worker message handler is
  // provided through the documented `globalThis.pdfjsWorker` seam.
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.mjs"),
  ]);
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  const lib = pdfjs as unknown as PdfJsLib;
  window.pdfjsLib = lib;
  return lib;
}

function fakePdfJsLib(): PdfJsLib {
  return {
    GlobalWorkerOptions: { workerSrc: "" },
    getDocument: () => ({
      promise: Promise.resolve({ numPages: 0, getPage: () => undefined as never }),
    }),
  };
}

afterEach(() => {
  delete window.pdfjsLib;
  delete (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker;
  resetPdfJsLoaderForTests();
  vi.restoreAllMocks();
});

describe("extractFromPastedText", () => {
  it("succeeds with the text unmodified", () => {
    const result = extractFromPastedText("Nota clinica sintetica.");
    expect(result.status).toBe("success");
    expect(result.format).toBe("pasted-text");
    expect(result.sourceName).toBe("pasted text");
    if (result.status === "success") expect(result.text).toBe("Nota clinica sintetica.");
  });

  it("fails explicitly with empty-input for whitespace-only text", () => {
    const result = extractFromPastedText("  \n\t ");
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("empty-input");
      expect(result.error.message).toMatch(/pasted text is empty/i);
    }
  });
});

describe("extractTxt", () => {
  it("extracts the TXT fixture with exact intended text", async () => {
    const result = await extractTxt(fixtureFile("sample-clinical-note.txt"));
    expect(result.status).toBe("success");
    expect(result.format).toBe("txt");
    expect(result.sourceName).toBe("sample-clinical-note.txt");
    if (result.status === "success") expect(result.text).toBe(EXPECTED_TXT + "\n");
    expect(result).toEqual(await extractTxt(fixtureFile("sample-clinical-note.txt")));
  });

  it("fails explicitly with empty-input for a whitespace-only TXT", async () => {
    const result = await extractTxt(new File(["  \n\t "], "empty.txt"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.error.code).toBe("empty-input");
  });
});

describe("extractDocx", () => {
  it("extracts the DOCX fixture through the real mammoth adapter", async () => {
    const result = await extractDocx(fixtureFile("sample-clinical-note.docx"));
    expect(result.status).toBe("success");
    expect(result.format).toBe("docx");
    if (result.status === "success") expect(result.text).toBe(EXPECTED_DOCX_RAW);
  });

  it("fails with typed extraction-failed for a corrupt DOCX", async () => {
    const result = await extractDocx(fixtureFile("corrupt.docx"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("extraction-failed");
      expect(result.error.message).toMatch(/corrupt|not a valid|no válida/i);
    }
  });

  it("fails explicitly with empty-input for a DOCX without text content", async () => {
    // Minimal DOCX whose only paragraph has no text run content.
    const { default: JSZip } = await import("jszip");
    const zip = JSZip();
    zip.file(
      "[Content_Types].xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        "</Types>"
    );
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        "</Relationships>"
    );
    zip.file(
      "word/document.xml",
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        "<w:body><w:p/></w:body></w:document>"
    );
    const generated = await zip.generateAsync({ type: "uint8array" });
    const bytes = new Uint8Array(generated);
    const result = await extractDocx(new File([bytes], "empty.docx"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.error.code).toBe("empty-input");
  });
});

describe("extractPdf", () => {
  it("extracts the text-bearing PDF fixture with exact intended text", async () => {
    await seedRealPdfJs();
    const result = await extractPdf(fixtureFile("sample-clinical-note.pdf"));
    expect(result.status).toBe("success");
    expect(result.format).toBe("pdf");
    if (result.status === "success") expect(result.text).toBe(EXPECTED_PDF);
  });

  it("reports pdf-no-text-layer for a valid PDF without text operators", async () => {
    await seedRealPdfJs();
    const result = await extractPdf(fixtureFile("sample-scanned.pdf"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("pdf-no-text-layer");
      expect(result.error.message).toMatch(/no text layer|likely a scan/i);
    }
  });

  it("fails with typed extraction-failed for a corrupt PDF", async () => {
    await seedRealPdfJs();
    const result = await extractPdf(fixtureFile("corrupt.pdf"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.error.code).toBe("extraction-failed");
  });
});

describe("extractPdf page coverage (RC-B 01, F-001)", () => {
  // A PDF is only usable when EVERY page is either digital text or verifiably
  // free of painting operators. A page that paints an image (including a
  // letterhead logo) may hold clinical content outside the text layer, so the
  // adapter must refuse the document instead of returning a partial success.
  it("refuses a mixed PDF whose second page only paints an image", async () => {
    await seedRealPdfJs();
    const result = await extractPdf(fixtureFile("sample-mixed-text-image.pdf"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("pdf-partial-text-coverage");
      expect(result.error.pages).toEqual([2]);
      expect(result.error.message).toMatch(/page 2/);
    }
  });

  it("refuses a page that carries digital text AND an image", async () => {
    await seedRealPdfJs();
    const result = await extractPdf(fixtureFile("sample-text-plus-image.pdf"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("pdf-partial-text-coverage");
      expect(result.error.pages).toEqual([1]);
    }
  });

  it.each([false, true])(
    "refuses visible vector content outside the text layer (same page: %s)",
    async (samePage) => {
      await seedRealPdfJs();
      const { PDFDocument } = await import("pdf-lib");
      const pdf = await PDFDocument.create();
      const first = pdf.addPage();
      first.drawText("Informe sintetico. Control estable.");
      const drawn = samePage ? first : pdf.addPage();
      drawn.drawRectangle({ x: 30, y: 60, width: 40, height: 12 });
      drawn.drawLine({ start: { x: 30, y: 90 }, end: { x: 150, y: 110 }, thickness: 2 });
      const bytes = new Uint8Array(await pdf.save());
      const result = await extractPdf(new File([bytes], "sintetico-vector.pdf"));
      expect(result.status).toBe("failed");
      if (result.status === "failed") {
        expect(result.error.code).toBe("pdf-partial-text-coverage");
        expect(result.error.pages).toEqual([samePage ? 1 : 2]);
      }
    }
  );

  it("accepts an authentically empty page followed by a digital page", async () => {
    await seedRealPdfJs();
    const result = await extractPdf(fixtureFile("sample-blank-and-text.pdf"));
    expect(result.status).toBe("success");
    if (result.status === "success") expect(result.text).toBe(PDF_PAGE_ONE);
  });

  it("extracts every page of a multipage digital PDF in order", async () => {
    await seedRealPdfJs();
    const result = await extractPdf(fixtureFile("sample-multipage-digital.pdf"));
    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.text).toBe([PDF_PAGE_ONE, PDF_PAGE_TWO, PDF_PAGE_THREE].join("\n\n"));
    }
  });

  it("keeps pdf-no-text-layer for a scanned document (image, no text)", async () => {
    await seedRealPdfJs();
    const result = await extractPdf(fixtureFile("sample-scanned-image.pdf"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.error.code).toBe("pdf-no-text-layer");
  });

  it("refuses instead of succeeding when page painting cannot be verified", async () => {
    // Doubt is never partial success: an uninspectable page with extractable
    // text on it is the same unverifiable-coverage risk as a painted image.
    window.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: "" },
      OPS: { paintImageXObject: 85 },
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 2,
          getPage: async (pageNumber: number) => ({
            getTextContent: async () => ({ items: [{ str: `pagina ${pageNumber}` }] }),
            getOperatorList: async () => {
              throw new Error("operator list unavailable");
            },
          }),
        }),
      }),
    };
    const result = await extractPdf(fixtureFile("sample-clinical-note.pdf"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("pdf-partial-text-coverage");
      expect(result.error.pages).toEqual([1, 2]);
    }
  });

  it("classifies every image-painting operator family as unverifiable", () => {
    const OPS: Record<string, number> = {
      save: 10,
      restore: 11,
      transform: 12,
      showText: 44,
      paintFormXObjectBegin: 66,
      paintFormXObjectEnd: 67,
      paintImageXObject: 85,
      paintImageXObjectRepeat: 86,
      paintInlineImageXObject: 87,
      paintInlineImageXObjectGroup: 88,
      paintImageMaskXObject: 89,
      paintImageMaskXObjectRepeat: 90,
      paintImageMaskXObjectGroup: 91,
      paintSolidColorImageMask: 92,
      paintJpegXObject: 93,
    };
    // Text/state/path operators are not painting operators.
    expect(hasNonTextPaintOperator([10, 11, 12, 44, 66, 67], OPS)).toBe(false);
    for (const name of [
      "paintImageXObject",
      "paintImageXObjectRepeat",
      "paintInlineImageXObject",
      "paintInlineImageXObjectGroup",
      "paintImageMaskXObject",
      "paintImageMaskXObjectRepeat",
      "paintImageMaskXObjectGroup",
      "paintSolidColorImageMask",
      "paintJpegXObject",
    ]) {
      expect(hasNonTextPaintOperator([10, OPS[name], 44], OPS)).toBe(true);
    }
    // Without the operator vocabulary nothing can be verified.
    expect(hasNonTextPaintOperator([44], undefined)).toBe(true);
  });
});

describe("text decoding authority (RC-B 01, F-002)", () => {
  // One shared byte-first decoder serves TXT and CSV: authorized encodings are
  // decoded exactly, legacy ones are refused. A substitution character would be
  // silent corruption of clinical content, so it must never be accepted.
  const SPANISH = "Diagnóstico: hipertensión arterial. TA 140/90, HbA1c 7,2 %.";

  it("keeps accented Spanish and clinical codes from a UTF-8 TXT file", async () => {
    const result = await extractTxt(new File([new TextEncoder().encode(SPANISH)], "nota.txt"));
    expect(result.status).toBe("success");
    if (result.status === "success") expect(result.text).toBe(SPANISH);
  });

  it("decodes a UTF-16LE TXT file that carries an explicit BOM", async () => {
    const bytes = new Uint8Array(2 + SPANISH.length * 2);
    bytes.set([0xff, 0xfe], 0);
    for (let index = 0; index < SPANISH.length; index += 1) {
      const code = SPANISH.charCodeAt(index);
      bytes[2 + index * 2] = code & 0xff;
      bytes[2 + index * 2 + 1] = (code >> 8) & 0xff;
    }
    const result = await extractTxt(new File([bytes], "nota-utf16.txt"));
    expect(result.status).toBe("success");
    if (result.status === "success") expect(result.text).toBe(SPANISH);
  });

  it("refuses a CP1252 TXT file instead of substituting the accented character", async () => {
    // "José" + " TA" in CP1252: 0xE9 is not a valid UTF-8 sequence.
    const cp1252 = new Uint8Array([0x4a, 0x6f, 0x73, 0xe9, 0x20, 0x54, 0x41]);
    const result = await extractTxt(new File([cp1252], "legacy-cp1252.txt"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("unsupported-encoding");
      expect(result.error.message).toMatch(/UTF-8/);
    }
    // No substituted character ever reaches the caller.
    expect(JSON.stringify(result)).not.toContain("\uFFFD");
  });
});

describe("extractFile dispatcher", () => {
  it("routes by lowercase extension, case-insensitively", async () => {
    const result = await extractFile(
      new File([fixtureBytes("sample-clinical-note.txt")], "NOTE.TXT")
    );
    expect(result.status).toBe("success");
    expect(result.format).toBe("txt");
  });

  it("rejects legacy .doc with an explicit unsupported-format failure", async () => {
    const result = await extractFile(fixtureFile("sample-legacy.doc"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe("unsupported-format");
      expect(result.error.message).toMatch(/\.doc/);
    }
  });

  it("rejects unknown extensions and extension-less files", async () => {
    const unknown = await extractFile(
      new File([fixtureBytes("sample-clinical-note.txt")], "report.rtf")
    );
    const noExtension = await extractFile(
      new File([fixtureBytes("sample-clinical-note.txt")], "noext")
    );
    expect(unknown.status).toBe("failed");
    expect(noExtension.status).toBe("failed");
    if (unknown.status === "failed" && noExtension.status === "failed") {
      expect(unknown.error.code).toBe("unsupported-format");
      expect(noExtension.error.message).toMatch(/no extension/);
    }
  });
});

describe("pdf.js lazy loader", () => {
  function captureInjectedScript() {
    let injected: HTMLScriptElement | null = null;
    const appendSpy = vi.spyOn(document.head, "appendChild").mockImplementation((node: Node) => {
      injected = node as HTMLScriptElement;
      return node;
    });
    return {
      appendSpy,
      // Throws on access when nothing was injected: every test that reads
      // `script` asserts an injection happened, and the non-throwing type
      // keeps the assertions free of null-narrowing noise.
      get script(): HTMLScriptElement {
        if (injected === null) throw new Error("no script was injected");
        return injected;
      },
    };
  }

  it("injects one same-origin script tag on first use and resolves with the API", async () => {
    const capture = captureInjectedScript();
    const pending = loadPdfJs();
    expect(capture.script).not.toBeNull();
    expect(capture.script.src.endsWith(PDFJS_LIB_SRC)).toBe(true);
    window.pdfjsLib = fakePdfJsLib();
    capture.script.onload?.(new Event("load"));
    await expect(pending).resolves.toBe(window.pdfjsLib);
    expect(capture.appendSpy).toHaveBeenCalledTimes(1);
  });

  it("reuses a single pending load for concurrent callers", async () => {
    const capture = captureInjectedScript();
    const first = loadPdfJs();
    const second = loadPdfJs();
    expect(second).toBe(first);
    window.pdfjsLib = fakePdfJsLib();
    capture.script.onload?.(new Event("load"));
    await expect(first).resolves.toBe(window.pdfjsLib);
  });

  it("rejects when the vendored script fails to load and allows a retry", async () => {
    const capture = captureInjectedScript();
    const pending = loadPdfJs();
    capture.script.onerror?.(new Event("error"));
    await expect(pending).rejects.toThrow(/could not be loaded/);
    // The failed load must not poison the next attempt: a new script is injected.
    const retryCapture = captureInjectedScript();
    const retry = loadPdfJs();
    expect(retryCapture.script).not.toBeNull();
    window.pdfjsLib = fakePdfJsLib();
    retryCapture.script.onload?.(new Event("load"));
    await expect(retry).resolves.toBe(window.pdfjsLib);
  });

  it("rejects when the script loads but the API is not exposed", async () => {
    const capture = captureInjectedScript();
    const pending = loadPdfJs();
    capture.script.onload?.(new Event("load"));
    await expect(pending).rejects.toThrow(/pdfjsLib is unavailable/);
  });

  it("does not inject any script when the API is already present", async () => {
    window.pdfjsLib = fakePdfJsLib();
    const { appendSpy } = captureInjectedScript();
    await expect(loadPdfJs()).resolves.toBe(window.pdfjsLib);
    expect(appendSpy).not.toHaveBeenCalled();
  });
});

describe("memory-only invariant during adapter extraction", () => {
  it("performs zero network attempts and zero storage writes across all fixture formats", async () => {
    await seedRealPdfJs();
    const monitor: NetworkMonitor = install(window);

    // Measure storage BEFORE spying: jsdom's Storage.length counts the spies'
    // own enumerable property definitions, which would distort the reading.
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    const setItemSpies = [
      vi.spyOn(window.localStorage, "setItem"),
      vi.spyOn(window.sessionStorage, "setItem"),
    ];
    const removeItemSpies = [
      vi.spyOn(window.localStorage, "removeItem"),
      vi.spyOn(window.sessionStorage, "removeItem"),
    ];
    const clearSpies = [
      vi.spyOn(window.localStorage, "clear"),
      vi.spyOn(window.sessionStorage, "clear"),
    ];

    try {
      const results = await Promise.all([
        extractFromPastedText(EXPECTED_TXT),
        extractTxt(fixtureFile("sample-clinical-note.txt")),
        extractDocx(fixtureFile("sample-clinical-note.docx")),
        extractPdf(fixtureFile("sample-clinical-note.pdf")),
        extractPdf(fixtureFile("sample-scanned.pdf")),
        extractFile(fixtureFile("sample-legacy.doc")),
      ]);

      expect(
        results.every((result) => result.status === "success" || result.status === "failed")
      ).toBe(true);
      expect(monitor.attempts()).toEqual([]);
      for (const spy of [...setItemSpies, ...removeItemSpies, ...clearSpies]) {
        expect(spy).not.toHaveBeenCalled();
      }
      // jsdom exposes no IndexedDB at all; if a runtime ever provides one,
      // this assertion fails loudly so the invariant must be re-proven.
      expect(window.indexedDB).toBeUndefined();
    } finally {
      monitor.uninstall();
    }
  });
});

describe("supported input size (T15 #19)", () => {
  const PHI_TOKEN_PREFIX = "SYNTH-PHI-ALPHA SYNTH-PHI-BETA ";

  it("accepts pasted text at exactly the supported boundary without truncation", () => {
    const text = PHI_TOKEN_PREFIX + "a".repeat(MAX_SUPPORTED_TEXT_LENGTH - PHI_TOKEN_PREFIX.length);
    expect(text.length).toBe(MAX_SUPPORTED_TEXT_LENGTH);
    expect(isTextWithinSupportedSize(text)).toBe(true);

    const result = extractFromPastedText(text);
    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.text.length).toBe(MAX_SUPPORTED_TEXT_LENGTH);
      expect(result.text).toBe(text);
    }
  });

  it("refuses pasted text one character over the boundary and stays payload-free", () => {
    const token = "SYNTH-PHI-GAMMA";
    const text = `${token} ` + "b".repeat(MAX_SUPPORTED_TEXT_LENGTH + 1 - token.length - 1);
    expect(text.length).toBe(MAX_SUPPORTED_TEXT_LENGTH + 1);
    expect(isTextWithinSupportedSize(text)).toBe(false);
    const expected = oversizeInputFor(text)!;

    const result = extractFromPastedText(text);
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe(OVERSIZE_INPUT_CODE);
      expect(result.error.message).toBe(expected.message);
    }
    // SD-3/SD-7: failure diagnostics never carry source payload.
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it("accepts a TXT file of exactly the supported length without truncation", async () => {
    const text = "c".repeat(MAX_SUPPORTED_TEXT_LENGTH);
    const result = await extractTxt(new File([text], "boundary.txt"));
    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.text.length).toBe(MAX_SUPPORTED_TEXT_LENGTH);
      expect(result.text).toBe(text);
    }
  });

  it("refuses a TXT file one character over the boundary and stays payload-free", async () => {
    const token = "SYNTH-PHI-DELTA";
    const text = `${token} ` + "d".repeat(MAX_SUPPORTED_TEXT_LENGTH + 1 - token.length - 1);
    const expected = oversizeInputFor(text)!;

    const result = await extractTxt(new File([text], "oversize.txt"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe(OVERSIZE_INPUT_CODE);
      expect(result.error.message).toBe(expected.message);
    }
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it("refuses the same oversize TXT through the extractFile dispatcher", async () => {
    const text = "e".repeat(MAX_SUPPORTED_TEXT_LENGTH + 1);
    const result = await extractFile(new File([text], "oversize.txt"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe(OVERSIZE_INPUT_CODE);
      expect(result.error.message).toBe(oversizeInputFor(text)!.message);
    }
  });

  it("oversizeFailureFor pins the branch for every format without parsing a fixture", () => {
    const small = "Synthetic note.";
    const boundary = "f".repeat(MAX_SUPPORTED_TEXT_LENGTH);
    expect(oversizeFailureFor("pasted-text", "pasted text", small)).toBeNull();
    expect(oversizeFailureFor("pasted-text", "pasted text", boundary)).toBeNull();

    const text = "g".repeat(MAX_SUPPORTED_TEXT_LENGTH + 5);
    const expected = oversizeInputFor(text)!;
    const cases: readonly { format: SourceFormat; sourceName: string }[] = [
      { format: "pasted-text", sourceName: "pasted text" },
      { format: "txt", sourceName: "note.txt" },
      { format: "docx", sourceName: "note.docx" },
      { format: "pdf", sourceName: "note.pdf" },
    ];
    for (const { format, sourceName } of cases) {
      const result = oversizeFailureFor(format, sourceName, text);
      expect(result).not.toBeNull();
      if (result) {
        expect(result.status).toBe("failed");
        expect(result.format).toBe(format);
        expect(result.sourceName).toBe(sourceName);
        expect(result.error.code).toBe(OVERSIZE_INPUT_CODE);
        expect(result.error.message).toBe(expected.message);
      }
    }
  });

  it("refuses an oversize PDF text layer through the real PDF adapter", async () => {
    // The DOCX and PDF adapters cannot have a >1M-character committed fixture,
    // so the shared guard is pinned directly for those formats above. This case
    // closes the wiring gap for PDF (the format most likely to reach the limit
    // in practice) with the same pre-seeded fake lib the loader tests use: the
    // guard must run on the decoded text of a real adapter call.
    const pageText = "p".repeat(MAX_SUPPORTED_TEXT_LENGTH + 1);
    const OPS = { paintImageXObject: 85 };
    window.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: "" },
      OPS,
      getDocument: () => ({
        promise: Promise.resolve({
          numPages: 1,
          getPage: () =>
            Promise.resolve({
              getTextContent: () => Promise.resolve({ items: [{ str: pageText }] }),
              // RC-B 01: a page with no painting operators is verified text,
              // so this double still exercises the SIZE authority only.
              getOperatorList: () => Promise.resolve({ fnArray: [OPS.paintImageXObject - 1] }),
            }),
        }),
      }),
    };

    const result = await extractPdf(new File([new Uint8Array([1])], "oversize.pdf"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe(OVERSIZE_INPUT_CODE);
      expect(result.error.message).toBe(oversizeInputFor(pageText)!.message);
    }
  });
});

describe("supported input size — DOCX adapter oracle (QA-004)", () => {
  afterEach(() => {
    mammothDouble.impl = null;
  });

  it("reaches the shared size guard through the real DOCX adapter and refuses payload-free", async () => {
    const token = "SYNTH-PHI-DOCX";
    const text = token + " " + "x".repeat(MAX_SUPPORTED_TEXT_LENGTH + 1 - token.length - 1);
    expect(text.length).toBe(MAX_SUPPORTED_TEXT_LENGTH + 1);
    const expected = oversizeInputFor(text)!;

    mammothDouble.impl = async () => ({ value: text, messages: [] });
    const result = await extractDocx(
      new File([fixtureBytes("sample-clinical-note.docx")], "oversize.docx")
    );

    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.code).toBe(OVERSIZE_INPUT_CODE);
      expect(result.error.message).toBe(expected.message);
    }
    // SD-3/SD-7: the failure diagnostics never carry the extracted payload.
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it("accepts DOCX text at exactly the supported boundary without truncation", async () => {
    const text = "y".repeat(MAX_SUPPORTED_TEXT_LENGTH);
    mammothDouble.impl = async () => ({ value: text, messages: [] });
    const result = await extractDocx(
      new File([fixtureBytes("sample-clinical-note.docx")], "boundary.docx")
    );
    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.text.length).toBe(MAX_SUPPORTED_TEXT_LENGTH);
      expect(result.text).toBe(text);
    }
  });

  it("FALSATION — bypassing the shared guard in the same adapter accepts oversize text", async () => {
    // Literal bypass: mock the size authority so its guard is a no-op, then
    // import a FRESH adapter instance. If the adapter really consulted the
    // guard (as the oracle above asserts), removing it makes the oversize
    // extraction succeed — proving the positive test is discriminating.
    vi.resetModules();
    vi.doMock("../engine/input-limits", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../engine/input-limits")>();
      return { ...actual, isTextWithinSupportedSize: () => true, oversizeInputFor: () => null };
    });
    const text = "w".repeat(MAX_SUPPORTED_TEXT_LENGTH + 1);
    mammothDouble.impl = async () => ({ value: text, messages: [] });
    const freshExtract = await import("./extract");
    const bypassed = await freshExtract.extractDocx(
      new File([fixtureBytes("sample-clinical-note.docx")], "oversize.docx")
    );
    vi.doUnmock("../engine/input-limits");
    vi.resetModules();

    expect(bypassed.status).toBe("success");
    if (bypassed.status === "success") {
      expect(bypassed.text.length).toBe(MAX_SUPPORTED_TEXT_LENGTH + 1);
    }
  });
});

describe("F-009 pre-read and PDF page budgets", () => {
  it.each(["txt", "docx", "pdf"])("refuses oversized %s before reading bytes", async (ext) => {
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(0));
    const file = { name: "synthetic." + ext, size: 10 * 1024 * 1024 + 1, arrayBuffer };
    const result = await extractFile(file);
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.error.code).toBe("input-too-large");
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
  it("checks the actual bytes even for a file-like object without size", async () => {
    const result = await extractFile({
      name: "synthetic.pdf",
      arrayBuffer: async () => new ArrayBuffer(10 * 1024 * 1024 + 1),
    });
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.error.code).toBe("input-too-large");
  });
  it("refuses oversized PDF page count without fetching pages and destroys loading task", async () => {
    const getPage = vi.fn(async () => {
      throw Error("must not fetch");
    });
    const destroy = vi.fn(async () => undefined);
    window.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: "" },
      getDocument: () => ({ promise: Promise.resolve({ numPages: 101, getPage }), destroy }),
    };
    const result = await extractPdf(new File([new Uint8Array([1])], "synthetic.pdf"));
    expect(result.status).toBe("failed");
    if (result.status === "failed") expect(result.error.code).toBe("input-too-large");
    expect(getPage).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledOnce();
  });
  it("destroys PDF loading task after parser rejection", async () => {
    const destroy = vi.fn(async () => undefined);
    window.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: "" },
      getDocument: () => ({ promise: Promise.reject(Error("synthetic-parser-failed")), destroy }),
    };
    expect((await extractPdf(new File([new Uint8Array([1])], "synthetic.pdf"))).status).toBe(
      "failed"
    );
    expect(destroy).toHaveBeenCalledOnce();
  });
});

it("F-009 refuses inconsistent OOXML before invoking Mammoth", async () => {
  const bytes = fixtureBytes("sample-clinical-note.docx");
  const view = new DataView(bytes.buffer);
  const central = view.getUint32(bytes.length - 22 + 16, true);
  view.setUint32(central + 24, 1, true);
  const parser = vi.fn(async () => ({ value: "Control estable.", messages: [] }));
  mammothDouble.impl = parser;
  try {
    const result = await extractDocx(new File([bytes], "synthetic.docx"));
    expect(result.status).toBe("failed");
    expect(parser).not.toHaveBeenCalled();
  } finally {
    mammothDouble.impl = null;
  }
});

describe("F-009 PDF parser deadline and incremental text budget", () => {
  it("terminates a stalled page and returns a typed refusal without waiting for late work", async () => {
    vi.useFakeTimers();
    const destroy = vi.fn(async () => undefined);
    const arrayBuffer = async () => new ArrayBuffer(1);
    const getPage = vi.fn(async () => ({
      getTextContent: () => new Promise<never>(() => undefined),
    }));
    window.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: "" },
      getDocument: () => ({ promise: Promise.resolve({ numPages: 1, getPage }), destroy }),
    };
    try {
      const pending = extractPdf({ name: "synthetic.pdf", arrayBuffer });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(destroy).toHaveBeenCalledOnce();
      expect(await pending).toMatchObject({
        status: "failed",
        error: { code: "extraction-failed", message: expect.stringMatching(/tiempo máximo/) },
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it("stops before requesting another page once cumulative extracted text exceeds budget", async () => {
    const destroy = vi.fn(async () => undefined);
    const getPage = vi.fn(async () => ({
      getTextContent: async () => ({ items: [{ str: "x".repeat(600_000) }] }),
      getOperatorList: async () => ({ fnArray: [] }),
    }));
    window.pdfjsLib = {
      GlobalWorkerOptions: { workerSrc: "" },
      OPS: { paintImageXObject: 85 },
      getDocument: () => ({ promise: Promise.resolve({ numPages: 3, getPage }), destroy }),
    };
    const result = await extractPdf({
      name: "synthetic.pdf",
      arrayBuffer: async () => new ArrayBuffer(1),
    });
    expect(result).toMatchObject({ status: "failed", error: { code: "input-too-large" } });
    expect(getPage).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledOnce();
  });
});

it("F-040 refuses a PDF with invisible rendering-mode text instead of turning it into visible output", async () => {
  await seedRealPdfJs();
  const { PDFDocument, setTextRenderingMode, TextRenderingMode } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText("Control estable.");
  page.pushOperators(setTextRenderingMode(TextRenderingMode.Invisible));
  page.drawText("SYNTH-HIDDEN-MARKER");
  const bytes = new Uint8Array(await pdf.save());
  const result = await extractPdf(new File([bytes], "synthetic-hidden.pdf"));
  expect(result.status).toBe("failed");
  if (result.status === "failed") expect(result.error.code).toBe("pdf-partial-text-coverage");
  expect(JSON.stringify(result)).not.toContain("SYNTH-HIDDEN-MARKER");
});

it("reports only the page with an ambiguous Dingbats glyph, never silently changing a tick to 3", async () => {
  await seedRealPdfJs();
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Control 3");
  const page = pdf.addPage();
  page.drawText("Control", { x: 40, y: 400 });
  page.drawText("✓", { x: 150, y: 400, font: await pdf.embedFont(StandardFonts.ZapfDingbats) });
  const result = await extractPdf(new File([new Uint8Array(await pdf.save())], "symbols.pdf"));
  expect(result).toMatchObject({
    status: "failed",
    error: { code: "pdf-partial-text-coverage", pages: [2] },
  });
});
