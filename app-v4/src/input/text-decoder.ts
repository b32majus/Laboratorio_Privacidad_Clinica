/**
 * Shared byte-first text decoder for the structured and document intake
 * (RC-B 01, F-002).
 *
 * One authority decides whether a TXT or CSV file may become text at all. The
 * previous behaviour decoded every file as UTF-8 with the platform's default
 * (non-fatal) decoder and, in some environments, through `Blob.text()`: a
 * CP1252 file then turned into `José` → `Jos�` and was accepted as if it were
 * complete. That is silent corruption of clinical content, so this module is
 * deliberately narrow and fail-closed (D-009):
 *
 *  - a UTF-8 BOM is authorized and removed;
 *  - UTF-16LE / UTF-16BE are authorized ONLY with their explicit BOM, because
 *    byte order is then a fact of the file instead of a guess;
 *  - a UTF-32 BOM is refused (this build does not decode UTF-32);
 *  - BOM-less input must be valid UTF-8: legacy single-byte encodings such as
 *    CP1252 are refused, never guessed, and characters are never substituted;
 *  - NUL bytes are refused (the classic signature of BOM-less UTF-16, which is
 *    ambiguous by construction);
 *  - the Unicode replacement character U+FFFD is refused as uncertainty: a
 *    decoder must never hand over "most of" a clinical text.
 *
 * Refusals carry a typed code and an English message. The Spanish presentation
 * of that code lives at the rendering boundary
 * (`presentation/domain-message-labels.ts`, `App.tsx`), never here.
 */

/** Machine code of every decoder refusal (one code, unambiguous remedies). */
export type TextDecodeFailureCode = "unsupported-encoding";

export type TextDecodeResult =
  | { readonly status: "decoded"; readonly text: string }
  | {
      readonly status: "failed";
      readonly code: TextDecodeFailureCode;
      readonly message: string;
    };

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;
const UTF16LE_BOM = [0xff, 0xfe] as const;
const UTF16BE_BOM = [0xfe, 0xff] as const;
/** UTF-32LE starts like UTF-16LE plus two zero bytes; UTF-32BE is its mirror. */
const UTF32LE_BOM = [0xff, 0xfe, 0x00, 0x00] as const;
const UTF32BE_BOM = [0x00, 0x00, 0xfe, 0xff] as const;

const REPLACEMENT_CHARACTER = "\uFFFD";
const NUL_CHARACTER = "\u0000";

const MESSAGES = {
  utf32:
    "The text file is encoded as UTF-32, which this build does not support. " +
    "Save it as UTF-8 (or as UTF-16 with a byte-order mark) and try again.",
  invalid:
    "The text file is not valid UTF-8 or valid UTF-16 with a byte-order mark; " +
    "it may have been saved in a legacy encoding such as CP1252. " +
    "Save it as UTF-8 and try again.",
  nul:
    "The text file contains NUL bytes without a byte-order mark, so its encoding " +
    "is ambiguous (probably UTF-16). Save it as UTF-8 or as UTF-16 with a " +
    "byte-order mark and try again.",
  replacement:
    "The text file contains the Unicode replacement character (U+FFFD), so its " +
    "decoding is uncertain and characters may have been lost. " +
    "Save it as UTF-8 and try again.",
} as const;

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[index] !== prefix[index]) return false;
  }
  return true;
}

function refused(message: string): TextDecodeResult {
  return { status: "failed", code: "unsupported-encoding", message };
}

/**
 * Decode ONE text-bearing file (TXT or CSV) from its bytes.
 *
 * The byte order is taken from the file itself: a BOM authorizes the encoding,
 * and its absence authorizes UTF-8 only. Anything else is a typed refusal — the
 * caller decides how to present it, and no partial text is ever returned.
 */
export function decodeTextBytes(bytes: ArrayBuffer | Uint8Array): TextDecodeResult {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

  if (view.length === 0) return { status: "decoded", text: "" };
  if (startsWith(view, UTF32LE_BOM) || startsWith(view, UTF32BE_BOM)) {
    return refused(MESSAGES.utf32);
  }

  let label = "utf-8";
  if (startsWith(view, UTF8_BOM)) label = "utf-8";
  else if (startsWith(view, UTF16LE_BOM)) label = "utf-16le";
  else if (startsWith(view, UTF16BE_BOM)) label = "utf-16be";

  let text: string;
  try {
    // `fatal` turns every invalid sequence into a refusal instead of a
    // substitution; the default `ignoreBOM: false` removes an authorized BOM.
    text = new TextDecoder(label, { fatal: true }).decode(view);
  } catch {
    return refused(MESSAGES.invalid);
  }

  if (text.includes(REPLACEMENT_CHARACTER)) return refused(MESSAGES.replacement);
  if (text.includes(NUL_CHARACTER)) return refused(MESSAGES.nul);
  return { status: "decoded", text };
}
