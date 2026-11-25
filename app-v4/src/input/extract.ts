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
import { loadPdfJs, PDFJS_WORKER_SRC, type PdfJsPage } from "./pdfjs-loader";
import {
  OVERSIZE_INPUT_CODE,
  isTextWithinSupportedSize,
  oversizeInputFor,
} from "../engine/input-limits";

export const PDF_NO_TEXT_LAYER_MESSAGE =
  "The PDF contains no extractable text; it is likely a scan or has no text layer.";

/**
 * Operator families that PAINT an image onto a page (RC-B 01, F-001): regular
 * and repeated image XObjects, inline images (single and grouped), image masks
 * (single, repeated and grouped), solid-color image masks and JPEG XObjects.
 *
 * A page carrying any of them holds visual content the text layer cannot
 * describe, so extractable text is not evidence of complete coverage. The
 * policy is deliberately conservative: letterhead logos, stamps and decorative
 * images are refused exactly like a scanned signature page, because the
 * adapter cannot tell them apart without inspecting the pixels, and a false
 * "complete" result would hide clinical content.
 *
 * Deliberate non-goal (documented, not inferred): vector path painting,
 * embedded font programs and form-XObject structure are NOT classified here.
 * The guarantee this enables is "no unverified image content", never universal
 * semantic integrity of the document.
 */
const IMAGE_PAINT_OPERATOR_NAMES: readonly string[] = [
  "paintImageXObject",
  "paintImageXObjectRepeat",
  "paintInlineImageXObject",
  "paintInlineImageXObjectGroup",
  "paintImageMaskXObject",
  "paintImageMaskXObjectRepeat",
  "paintImageMaskXObjectGroup",
  "paintSolidColorImageMask",
  "paintJpegXObject",
];

/**
 * Whether one page's operator list paints an image, or cannot be verified.
 *
 * Returns `true` (unverifiable) when the operator vocabulary is absent, or
 * when none of {@link IMAGE_PAINT_OPERATOR_NAMES} resolves to a code in it:
 * an unknown vocabulary is indistinguishable from an image, and a doubt must
 * never be read as coverage.
 */
export function hasImagePaintOperator(
  fnArray: readonly number[],
  ops: Readonly<Record<string, number>> | undefined
): boolean {
  if (!ops) return true;
  const codes = new Set<number>();
  for (const name of IMAGE_PAINT_OPERATOR_NAMES) {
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
    `(an image or image mask). Part of the document may hold clinical content ` +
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
 * Deliberate non-change: there is no byte-based pre-check on `File.size`. The
 * authority is measured in UTF-16 code units, so a byte comparison would mix
 * units and could falsely refuse valid multilingual input. Reading the file
 * and refusing on the decoded text keeps one consistent unit.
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
  let bytes: ArrayBuffer;
  try {
    bytes = await readFileBytes(file);
  } catch {
    return failure(
      "txt",
      file.name,
      "extraction-failed",
      `The TXT file "${file.name}" could not be read.`
    );
  }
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
      `The TXT file "${file.name}" is empty; provide a file with content.`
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
  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await readFileBytes(file);
  } catch {
    return failure(
      "docx",
      file.name,
      "extraction-failed",
      `The DOCX file "${file.name}" could not be read.`
    );
  }

  try {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ arrayBuffer, buffer: arrayBuffer });
    const text = result.value ?? "";
    if (text.trim().length === 0) {
      return failure(
        "docx",
        file.name,
        "empty-input",
        `The DOCX file "${file.name}" contains no extractable text.`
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
      `The DOCX file "${file.name}" could not be parsed; it may be corrupt or not a valid DOCX document.`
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
 *  - a page with text and no image painting is covered;
 *  - a page with no text and no image painting is authentically empty (only
 *    accepted because the absence of painting operators was verified);
 *  - a page that paints an image or an image mask, WITH or WITHOUT text, holds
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
  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await readFileBytes(file);
  } catch {
    return failure(
      "pdf",
      file.name,
      "extraction-failed",
      `The PDF file "${file.name}" could not be read.`
    );
  }

  try {
    const pdfjsLib = await loadPdfJs();
    pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_SRC;
    // pdf.js requires typed-array bytes; copy-free view over the file buffer.
    const data = new Uint8Array(arrayBuffer);
    const pdf = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;

    const pageTexts: string[] = [];
    const unverifiablePages: number[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const textContent = await page.getTextContent();
      pageTexts.push(textContent.items.map((item) => item.str ?? "").join(" "));
      if (await pagePaintsUnverifiableContent(page, pdfjsLib.OPS)) {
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
  } catch {
    return failure(
      "pdf",
      file.name,
      "extraction-failed",
      `The PDF file "${file.name}" could not be parsed; it may be corrupt or not a valid PDF document.`
    );
  }
}

/**
 * Whether this page may hold content outside the text layer. `true` means
 * unverifiable (painted image/mask, missing `getOperatorList`, failed or
 * malformed operator list); `false` means the page was verified to paint no
 * image at all.
 */
async function pagePaintsUnverifiableContent(
  page: PdfJsPage,
  ops: Readonly<Record<string, number>> | undefined
): Promise<boolean> {
  if (typeof page.getOperatorList !== "function") return true;
  try {
    const operatorList = await page.getOperatorList();
    const fnArray = operatorList?.fnArray;
    if (!Array.isArray(fnArray)) return true;
    return hasImagePaintOperator(fnArray, ops);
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
        `The file "${file.name}" has an unsupported type "${
          extension ? `.${extension}` : "(no extension)"
        }"; supported types: TXT, PDF, DOCX.`
      );
  }
}

/** Type guard narrowing an {@link ExtractedSource} to its failure variant. */
export function isExtractionFailure(
  extracted: ExtractedSource
): extracted is ExtractedSourceFailure {
  return extracted.status === "failed";
}
