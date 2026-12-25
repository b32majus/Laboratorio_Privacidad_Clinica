/**
 * Deterministic oracles for the shared byte-first text decoder (RC-B 01,
 * F-002). The decoder is the ONE authority that turns TXT/CSV bytes into text:
 * no `Blob.text()`, no permissive UTF-8, no CP1252 guessing, no replacement
 * characters. Every case below can disagree with the implementation because
 * each one pins an exact decoded string or a refusal code.
 *
 * All content is synthetic; no real patient data is used.
 */
import { describe, expect, it } from "vitest";

import { decodeTextBytes } from "./text-decoder";

/** Exact text an authorized decode must reproduce character by character. */
const SPANISH_SAMPLE =
  "Informe de alta. Diagnóstico: hipertensión arterial. " +
  "Constantes: TA 140/90, FC 78, IMC 27,4, HbA1c 7,2 %. " +
  "Motivo: revisión anual; sin alergias conocidas.";

const textEncoder = new TextEncoder();

function utf8(text: string): Uint8Array {
  return textEncoder.encode(text);
}

function withBom(bom: readonly number[], payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(bom.length + payload.length);
  out.set(bom, 0);
  out.set(payload, bom.length);
  return out;
}

/** Encode UTF-16 code units in the given byte order, without a BOM. */
function utf16(text: string, order: "le" | "be"): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const high = (code >> 8) & 0xff;
    const low = code & 0xff;
    out[index * 2] = order === "le" ? low : high;
    out[index * 2 + 1] = order === "le" ? high : low;
  }
  return out;
}

const UTF8_BOM = [0xef, 0xbb, 0xbf];
const UTF16LE_BOM = [0xff, 0xfe];
const UTF16BE_BOM = [0xfe, 0xff];
const UTF32LE_BOM = [0xff, 0xfe, 0x00, 0x00];
const UTF32BE_BOM = [0x00, 0x00, 0xfe, 0xff];

function expectDecoded(bytes: Uint8Array, expected: string): void {
  const result = decodeTextBytes(bytes);
  expect(result.status).toBe("decoded");
  if (result.status === "decoded") expect(result.text).toBe(expected);
}

function expectRefused(bytes: Uint8Array, pattern: RegExp): void {
  const result = decodeTextBytes(bytes);
  expect(result.status).toBe("failed");
  if (result.status === "failed") {
    expect(result.code).toBe("unsupported-encoding");
    expect(result.message).toMatch(pattern);
    // A refusal never smuggles a guessed or substituted text out.
    expect(result).not.toHaveProperty("text");
  }
}

describe("decodeTextBytes — authorized encodings", () => {
  it("decodes strict UTF-8 without a BOM, preserving Spanish accents and clinical codes", () => {
    expectDecoded(utf8(SPANISH_SAMPLE), SPANISH_SAMPLE);
  });

  it("accepts a UTF-8 BOM and strips it from the decoded text", () => {
    expectDecoded(withBom(UTF8_BOM, utf8(SPANISH_SAMPLE)), SPANISH_SAMPLE);
  });

  it("decodes UTF-16LE only with an explicit BOM", () => {
    expectDecoded(withBom(UTF16LE_BOM, utf16(SPANISH_SAMPLE, "le")), SPANISH_SAMPLE);
  });

  it("decodes UTF-16BE only with an explicit BOM", () => {
    expectDecoded(withBom(UTF16BE_BOM, utf16(SPANISH_SAMPLE, "be")), SPANISH_SAMPLE);
  });

  it("decodes empty bytes to empty text (the caller owns emptiness semantics)", () => {
    expectDecoded(new Uint8Array(0), "");
  });
});

describe("decodeTextBytes — refusals (never a guess, never a substitution)", () => {
  it("refuses UTF-32 little-endian (a BOM this build does not support)", () => {
    expectRefused(withBom(UTF32LE_BOM, utf8(SPANISH_SAMPLE)), /UTF-8/);
  });

  it("refuses UTF-32 big-endian", () => {
    expectRefused(withBom(UTF32BE_BOM, utf8(SPANISH_SAMPLE)), /UTF-8/);
  });

  it("refuses CP1252 bytes instead of substituting the accented character", () => {
    // "José" in CP1252: 0xE9 alone is not a valid UTF-8 sequence.
    expectRefused(new Uint8Array([0x4a, 0x6f, 0x73, 0xe9]), /UTF-8/);
  });

  it("refuses an invalid UTF-8 byte", () => {
    expectRefused(new Uint8Array([0x41, 0xff, 0x42]), /UTF-8/);
  });

  it("refuses BOM-less UTF-16 (NUL bytes) as ambiguous", () => {
    expectRefused(utf16("Hola", "le"), /UTF-16|NUL/);
  });

  it("refuses a literal U+FFFD replacement character as uncertainty", () => {
    expectRefused(withBom(UTF8_BOM, utf8(`dato${"\uFFFD"}inseguro`)), /sustituc|replacement/i);
  });

  it("refuses truncated UTF-16 (odd byte length) instead of guessing the tail", () => {
    const truncated = withBom(UTF16LE_BOM, utf16("Datos", "le")).subarray(0, 7);
    expectRefused(truncated, /UTF-8|UTF-16/);
  });
});
