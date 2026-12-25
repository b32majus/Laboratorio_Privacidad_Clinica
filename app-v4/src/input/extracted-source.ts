/**
 * Common extracted-source contract for V4 input adapters (T06 #10, SPEC_V4
 * BATCH_AND_STRUCTURED.md §4).
 *
 * Every adapter (pasted text, TXT, DOCX, PDF) returns this same discriminated
 * union so its outcomes are directly consumable by Job state. Extraction
 * failure and unsupported formats are EXPLICIT non-success results (D-009
 * fail-closed): they must never be represented as an apparently successful
 * empty document.
 *
 * All returned objects are frozen plain objects. Extracted text is sensitive
 * content and stays memory-only (D-013): this module never persists, logs, or
 * transmits it, and contains no storage or network code.
 */
import { OVERSIZE_INPUT_CODE } from "../engine/input-limits";

/** Input formats owned by the T06 adapters. */
export type SourceFormat = "pasted-text" | "txt" | "docx" | "pdf";

/**
 * Machine-readable failure codes (D-009). `empty-input` covers empty pasted
 * text and empty/whitespace-only TXT files; `pdf-no-text-layer` marks a
 * structurally valid PDF that yields no text at all (likely a scan);
 * `pdf-partial-text-coverage` marks a PDF with some extractable text whose
 * visual content cannot be verified (RC-B 01 / F-001), so the document can
 * never be an apparently complete success;
 * `input-too-large` refuses a document above the supported size authority
 * (`../engine/input-limits`) with an actionable split path. The last member
 * is derived from the shared code value so the vocabulary can never drift
 * from the authority.
 */
export type ExtractionErrorCode =
  | "empty-input"
  | "unsupported-format"
  | "extraction-failed"
  | "pdf-no-text-layer"
  | "pdf-partial-text-coverage"
  | "unsupported-encoding"
  | typeof OVERSIZE_INPUT_CODE;

export type ExtractedSourceSuccess = {
  readonly status: "success";
  readonly format: SourceFormat;
  readonly sourceName: string;
  readonly text: string;
};

export type ExtractedSourceFailure = {
  readonly status: "failed";
  readonly format: SourceFormat | "unknown";
  readonly sourceName: string;
  readonly error: {
    readonly code: ExtractionErrorCode;
    readonly message: string;
    /**
     * 1-based page numbers of the pages that made the document unusable, when
     * the adapter can name them (RC-B 01: PDF page-coverage failures). It is
     * structural information only — never any page content.
     */
    readonly pages?: readonly number[];
  };
};

/** Discriminated union returned by every input adapter. */
export type ExtractedSource = ExtractedSourceSuccess | ExtractedSourceFailure;

/** Minimal file surface the adapters need (satisfied by the DOM `File`). */
export type SourceFileLike = {
  readonly name: string;
  readonly size?: number;
  /**
   * Present on browser `File`/`Blob`; absent in some test environments.
   *
   * There is deliberately NO `text()` member (RC-B 01, F-002): `Blob.text()`
   * decodes UTF-8 non-fatally, so it would turn a legacy CP1252 file into text
   * with replacement characters instead of refusing it. Every text-bearing
   * adapter reads BYTES and goes through `input/text-decoder.ts`.
   */
  arrayBuffer?(): Promise<ArrayBuffer>;
};

/** Lowercase extension of a file name, without the leading dot. */
export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : "";
}

function freezeSource(source: ExtractedSource): ExtractedSource {
  if (source.status === "failed") {
    const pages = source.error.pages;
    return Object.freeze({
      ...source,
      error: Object.freeze({
        ...source.error,
        ...(pages === undefined ? {} : { pages: Object.freeze([...pages]) }),
      }),
    });
  }
  return Object.freeze({ ...source });
}

/** Build a frozen success result. */
export function success(
  format: SourceFormat,
  sourceName: string,
  text: string
): ExtractedSourceSuccess {
  return freezeSource({ status: "success", format, sourceName, text }) as ExtractedSourceSuccess;
}

/** Build a frozen failure result with a typed code and an English message. */
export function failure(
  format: SourceFormat | "unknown",
  sourceName: string,
  code: ExtractionErrorCode,
  message: string,
  pages?: readonly number[]
): ExtractedSourceFailure {
  return freezeSource({
    status: "failed",
    format,
    sourceName,
    error: { code, message, ...(pages === undefined ? {} : { pages }) },
  }) as ExtractedSourceFailure;
}
