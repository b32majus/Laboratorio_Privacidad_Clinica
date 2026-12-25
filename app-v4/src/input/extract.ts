import { PdfSymbolFonts } from "./pdf-symbol-fonts";
/**
 * Unified text/document input adapters (T06 #10, SPEC_V4_BATCH_AND_STRUCTURED
 * §4): pasted text, TXT, DOCX and text-bearing PDF, all returning the common
 * `ExtractedSource` contract consumable by Job state.
 *
 * Failure semantics are fail-closed (D-009): empty input, unsupported formats,
 * parser failures, unauthorized text encodings and PDFs whose text layer does
 * not cover the document are explicit typed non-success results — never an
 * apparently successful empty or partial document.
 *
 * Heavy parsers load lazily (SPEC_V4_QUALITY_SECURITY_DEPLOY §7): mammoth is
 * dynamically imported only for DOCX, vendored pdf.js only for PDF. Extracted
 * text is sensitive content kept memory-only (D-013): this module never
 * persists, logs, or transmits it.
 */
import {
  extensionOf,
  failure,
  success,
  type ExtractedSource,
  type ExtractedSourceFailure,
  type SourceFileLike,
  type SourceFormat,
} from "./extracted-source";
import { decodeTextBytes } from "./text-decoder";
import { zipAdmissionFailure } from "./zip-admission";
import { fileBudgetFailure, pdfPageBudgetFailure } from "./parser-budget";
import { loadPdfJs, PDFJS_WORKER_SRC, type PdfJsPage, type PdfJsLoadingTask } from "./pdfjs-loader";
import {
  OVERSIZE_INPUT_CODE,
  isTextWithinSupportedSize,
  oversizeInputFor,
  oversizeInputForLength,
} from "../engine/input-limits";

export const PDF_NO_TEXT_LAYER_MESSAGE =
  "The PDF contains no extractable text; it is likely a scan or has no text layer.";

/**
 * Non-text paint operations. The text layer cannot establish the meaning
 * of images, vector drawings, charts, or annotation appearances. Reject
 * these conservatively until a separately verified local visual workflow
 * exists; even decorative artwork can trigger the refusal.
 * This is not a guarantee of semantic completeness or visible-text order.
 */
const NON_TEXT_PAINT_OPERATOR_NAMES: readonly string[] = [
  "paintImageXObject",
  "paintImageXObjectRepeat",
  "paintInlineImageXObject",
  "paintInlineImageXObjectGroup",
  "paintImageMaskXObject",
  "paintImageMaskXObjectRepeat",
  "paintImageMaskXObjectGroup",
  "paintSolidColorImageMask",
  "paintJpegXObject",
  "stroke",
  "closeStroke",
  "fill",
  "eoFill",
  "fillStroke",
  "eoFillStroke",
  "closeFillStroke",
  "closeEOFillStroke",
  "shadingFill",
  "beginAnnotation",
];

/**
 * Whether one page paints non-text content, or cannot be verified.
 *
 * Returns `true` (unverifiable) when the operator vocabulary is absent, or
 * when none of {@link NON_TEXT_PAINT_OPERATOR_NAMES} resolves to a code in it:
 * an unknown vocabulary cannot establish coverage, and doubt must
 * never be read as coverage.
 */
export function hasNonTextPaintOperator(
  fnArray: readonly number[],
  ops: Readonly<Record<string, number>> | undefined
): boolean {
  if (!ops) return true;
  const codes = new Set<number>();
  for (const name of NON_TEXT_PAINT_OPERATOR_NAMES) {
    const code = ops[name];
    if (typeof code === "number") codes.add(code);
  }
  if (codes.size === 0) return true;
  return fnArray.some((code) => codes.has(code));
}

/**
 * English typed message for a PDF whose text does not cover the whole
 * document. It names page numbers only — never any page content (D-013).
 */
function partialCoverageMessage(pages: readonly number[]): string {
  const list = `page${pages.length === 1 ? "" : "s"} ${pages.join(", ")}`;
  return (
    `The PDF has extractable text, but ${list} ` +
    `${pages.length === 1 ? "contains" : "contain"} visual content that cannot be verified ` +
    `(images, drawings, ambiguous symbols or annotations). Part of the document may hold clinical content ` +
    `outside the text layer. Use the original document with a complete text layer, ` +
    `or convert it to text locally before creating a job.`
  );
}

/**
 * Read the file's bytes. Uses the native `Blob.arrayBuffer()` when present;
 * otherwise falls back to `FileReader.readAsArrayBuffer` (equivalent public
 * API, available in environments — e.g. jsdom test runs — whose `Blob`
 * implementation predates the promise-based read methods).
 */
async function readFileBytes(file: SourceFileLike): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("Blob read failed."));
    reader.readAsArrayBuffer(file as unknown as Blob);
  });
}

/**
 * Shared oversize guard for the four input adapters (T15 #19, SD-1/SD-4).
 * Exported so the deterministic oracle in `extract.test.ts` can execute this
 * branch for every format; the four adapters `extractFromPastedText`,
 * `extractTxt`, `extractDocx` and `extractPdf` are its only production
 * callers.
 *
 * Returns `null` while the decoded text is within the supported size authority
 * (`../engine/input-limits`), otherwise a typed failure carrying the SHARED
 * actionable message verbatim. No part of the rejected text is ever included
 * in the result (SD-3/SD-7).
 *
 * Ordering: each adapter runs its own empty/whitespace check BEFORE this guard,
 * so an oversize input that is also whitespace-only still reports
 * `empty-input`; oversize input with real content always reports
 * `input-too-large`.
 *
 * File-byte admission is a separate parser-resource guard (F-009), not
 * a substitute for the decoded UTF-16 length authority.
 */
export function oversizeFailureFor(
  format: SourceFormat,
  sourceName: string,
  text: string
): ExtractedSourceFailure | null {
  if (isTextWithinSupportedSize(text)) return null;
  return failure(format, sourceName, OVERSIZE_INPUT_CODE, oversizeInputFor(text)!.message);
}

/**
 * Pasted text adapter (D-009): empty/whitespace-only input is an explicit
 * empty-input failure. Successful text is returned unmodified — the adapter
 * never trims or truncates user content.
 */
export function extractFromPastedText(text: string): ExtractedSource {
  if (text.trim().length === 0) {
    return failure(
      "pasted-text",
      "pasted text",
      "empty-input",
      "Pasted text is empty; provide text before creating a job."
    );
  }
  const oversize = oversizeFailureFor("pasted-text", "pasted text", text);
  if (oversize) return oversize;
  return success("pasted-text", "pasted text", text);
}

/**
 * TXT adapter: bytes are decoded by the ONE shared byte-first authority
 * (`input/text-decoder.ts`, RC-B 01 / F-002). Empty/whitespace-only files are
 * an explicit empty-input failure; an encoding the decoder cannot authorize is
 * an explicit typed `unsupported-encoding` failure, never silently substituted
 * text.
 */
export async function extractTxt(file: SourceFileLike): Promise<ExtractedSource> {
  const admission = fileBudgetFailure(file.size);
  if (admission) return failure("txt", file.name, admission.code, admission.message);
  let bytes: ArrayBuffer;
  try {
    bytes = await readFileBytes(file);
  } catch {
    return failure("txt", file.name, "extraction-failed", `The TXT file could not be read.`);
  }
  const actual = fileBudgetFailure(bytes.byteLength);
  if (actual) return failure("txt", file.name, actual.code, actual.message);
  const decoded = decodeTextBytes(bytes);
  if (decoded.status === "failed") {
    return failure("txt", file.name, decoded.code, decoded.message);
  }
  const text = decoded.text;
  if (text.trim().length === 0) {
    return failure(
      "txt",
      file.name,
      "empty-input",
      `The TXT file is empty; provide a file with content.`
    );
  }
  const oversize = oversizeFailureFor("txt", file.name, text);
  if (oversize) return oversize;
  return success("txt", file.name, text);
}

/**
 * DOCX adapter: mammoth 1.12.0 (npm) bundled via Vite, loaded lazily with a
 * dynamic import. `extractRawText({ arrayBuffer })` is the browser contract;
 * the identical ArrayBuffer is also passed as `buffer` so the package's Node
 * unzip variant (used by test environments that do not apply the package's
 * browser field) resolves the same bytes without a second copy.
 */
export async function extractDocx(file: SourceFileLike): Promise<ExtractedSource> {
  const admission = fileBudgetFailure(file.size);
  if (admission) return failure("docx", file.name, admission.code, admission.message);
  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await readFileBytes(file);
  } catch {
    return failure("docx", file.name, "extraction-failed", `The DOCX file could not be read.`);
  }

  const actual = fileBudgetFailure(arrayBuffer.byteLength);
  if (actual) return failure("docx", file.name, actual.code, actual.message);
  const zip = await zipAdmissionFailure(arrayBuffer);
  if (zip) return failure("docx", file.name, zip.code, zip.message);
  try {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer, buffer: arrayBuffer });
    const text = result.value ?? "";
    if (text.trim().length === 0) {
      return failure(
        "docx",
        file.name,
        "empty-input",
        `The DOCX file contains no extractable text.`
      );
    }
    const oversize = oversizeFailureFor("docx", file.name, text);
    if (oversize) return oversize;
    return success("docx", file.name, text);
  } catch {
    return failure(
      "docx",
      file.name,
      "extraction-failed",
      `The DOCX file could not be parsed; it may be corrupt or not a valid DOCX document.`
    );
  }
}

/**
 * PDF adapter: vendored same-origin pdf.js, loaded lazily on first PDF use.
 * Mirrors the legacy extraction semantics: per page, text items are joined
 * with " " and pages are joined with "\n\n", then the total is trimmed.
 *
 * `isEvalSupported: false` is MANDATORY at every getDocument call site
 * (CVE-2024-4367 mitigation; enforced by scripts/ci/check-pdfjs-eval-guard).
 *
 * Coverage authority (RC-B 01, F-001): extractable text on SOME page is not
 * evidence that the whole document is text. Each page is classified from its
 * text items and its operator list:
 *
 *  - a page with text and no detected non-text painting is provisionally covered;
 *  - a page with no text and no detected non-text painting may be blank;
 *  - a page with non-text painting, WITH or WITHOUT text, may hold
 *    content the text layer cannot describe → the document is refused with
 *    the typed `pdf-partial-text-coverage` failure naming those pages;
 *  - a page whose operator list cannot be read is unverifiable → refused the
 *    same way (doubt is never a partial success).
 *
 * A document that yields no text at all keeps the historic explicit
 * `pdf-no-text-layer` failure (the scan case), so the two outcomes stay
 * distinguishable for the human and for batch items.
 */
export async function extractPdf(file: SourceFileLike): Promise<ExtractedSource> {
  const admission = fileBudgetFailure(file.size);
  if (admission) return failure("pdf", file.name, admission.code, admission.message);
  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await readFileBytes(file);
  } catch {
    return failure("pdf", file.name, "extraction-failed", `The PDF file could not be read.`);
  }

  const actual = fileBudgetFailure(arrayBuffer.byteLength);
  if (actual) return failure("pdf", file.name, actual.code, actual.message);
  let task: PdfJsLoadingTask | undefined;
  const timeoutError = new Error("PDF deadline");
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(timeoutError);
    }, 120_000);
  });
  const bounded = <T>(work: Promise<T>): Promise<T> => Promise.race([work, deadline]);
  try {
    const pdfjsLib = await bounded(loadPdfJs());
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
    // pdf.js requires typed-array bytes; copy-free view over the file buffer.
    const data = new Uint8Array(arrayBuffer);
    task = pdfjsLib.getDocument({
      data,
      isEvalSupported: false,
      stopAtErrors: true,
      useSystemFonts: true,
      useWorkerFetch: false,
      StandardFontDataFactory: PdfSymbolFonts,
    });
    const pdf = await bounded(task.promise);
    const pageBudget = pdfPageBudgetFailure(pdf.numPages);
    if (pageBudget) return failure("pdf", file.name, pageBudget.code, pageBudget.message);

    const pageTexts: string[] = [];
    const unverifiablePages: number[] = [];
    let extractedLength = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await bounded(pdf.getPage(pageNumber));
      const textContent = await bounded(page.getTextContent());
      const pageText = textContent.items.map((item) => item.str ?? "").join(" ");
      extractedLength += pageText.length + (pageNumber > 1 ? 2 : 0);
      const budget = oversizeInputForLength(extractedLength);
      if (budget) return failure("pdf", file.name, budget.code, budget.message);
      pageTexts.push(pageText);
      if (await bounded(pagePaintsUnverifiableContent(page, pdfjsLib.OPS, textContent.items))) {
        unverifiablePages.push(pageNumber);
      }
    }

    const fullText = pageTexts.join("\n\n").trim();
    if (fullText.length === 0) {
      return failure("pdf", file.name, "pdf-no-text-layer", PDF_NO_TEXT_LAYER_MESSAGE);
    }
    if (unverifiablePages.length > 0) {
      return failure(
        "pdf",
        file.name,
        "pdf-partial-text-coverage",
        partialCoverageMessage(unverifiablePages),
        unverifiablePages
      );
    }
    const oversize = oversizeFailureFor("pdf", file.name, fullText);
    if (oversize) return oversize;
    return success("pdf", file.name, fullText);
  } catch (error) {
    if (error === timeoutError) {
      return failure(
        "pdf",
        file.name,
        "extraction-failed",
        "Se ha alcanzado el tiempo máximo de lectura del PDF. Divide el documento o vuelve a guardarlo en tu equipo."
      );
    }
    return failure(
      "pdf",
      file.name,
      "extraction-failed",
      `The PDF file could not be parsed; it may be corrupt or not a valid PDF document.`
    );
  } finally {
    // Destroy the loading task (including worker resources) on every outcome.
    // A teardown failure cannot convert an unsuccessful extraction to success.
    try {
      const cleanup = task?.destroy?.();
      if (cleanup) {
        // Do not wait indefinitely for an already-stalled worker to confirm teardown.
        if (expired) void cleanup.catch(() => undefined);
        else await bounded(cleanup).catch(() => undefined);
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Whether this page may hold content outside the text layer. `true` means
 * unverifiable (non-text painting, missing `getOperatorList`, failed or
 * malformed operator list); `false` means the page was verified to paint no
 * recognized non-text operation.
 */
async function pagePaintsUnverifiableContent(
  page: PdfJsPage,
  ops: Readonly<Record<string, number>> | undefined,
  items: readonly { fontName?: string; str?: unknown }[]
): Promise<boolean> {
  if (typeof page.getOperatorList !== "function") return true;
  try {
    const operatorList = await page.getOperatorList();
    const fnArray = operatorList?.fnArray;
    if (!Array.isArray(fnArray)) return true;
    if (hasNonTextPaintOperator(fnArray, ops)) return true;
    // A standard Dingbats check mark can decode to ASCII "3" even
    // with its font installed. Never guess its meaning or edit digits.
    // PDF.js resolves these font objects when building the operator list.
    for (const item of items) {
      if (!item.fontName || typeof item.str !== "string" || !/[!-~]/.test(item.str)) continue;
      const name = page.commonObjs?.get(item.fontName)?.name;
      if (name && /^(?:[A-Z]{6}\+)?ZapfDingbats$/i.test(name)) return true;
    }
    // An invisible/OCR text layer or transparent graphics state is not
    // evidence of the visible content. Refuse the whole document for now;
    // never turn hidden text into visible Safe output by default.
    for (let i = 0; i < fnArray.length; i++) {
      const args = operatorList.argsArray?.[i];
      if (ops?.setTextRenderingMode === fnArray[i]) {
        if (!Array.isArray(args) || args[0] !== 0) return true;
      }
      if (ops?.setGState === fnArray[i]) {
        if (!Array.isArray(args) || !Array.isArray(args[0])) return true;
        for (const setting of args[0]) {
          if (!Array.isArray(setting)) return true;
          if ((setting[0] === "ca" || setting[0] === "CA") && setting[1] !== 1) return true;
          if (setting[0] === "SMask" && setting[1] !== false) return true;
        }
      }
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Dispatch a file to its adapter by lowercase extension. Case-insensitive.
 * Legacy `.doc` is an explicit unsupported-format failure with a message that
 * names the supported types (FILE-001); `.doc` is also never advertised in
 * the file input's accept attribute.
 */
export async function extractFile(file: SourceFileLike): Promise<ExtractedSource> {
  const extension = extensionOf(file.name);
  switch (extension) {
    case "txt":
      return extractTxt(file);
    case "docx":
      return extractDocx(file);
    case "pdf":
      return extractPdf(file);
    case "doc":
      return failure(
        "unknown",
        file.name,
        "unsupported-format",
        `Legacy Word ".doc" files are not supported; convert the document to DOCX or TXT and try again. Supported types: TXT, PDF, DOCX.`
      );
    default:
      return failure(
        "unknown",
        file.name,
        "unsupported-format",
        extension
          ? "The file has an unsupported type; supported types: TXT, PDF, DOCX."
          : "The file has no extension; supported types: TXT, PDF, DOCX."
      );
  }
}

/** Type guard narrowing an {@link ExtractedSource} to its failure variant. */
export function isExtractionFailure(
  extracted: ExtractedSource
): extracted is ExtractedSourceFailure {
  return extracted.status === "failed";
}
