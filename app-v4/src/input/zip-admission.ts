/**
 * F-009: conservative OOXML ZIP admission, not a general-purpose ZIP parser.
 * Validate the layout before allowing the governed document parser to run.
 * The native streaming inflater independently verifies output length and CRC;
 * no expanded entry is retained. All operations are browser-local.
 * Limits are provisional engineering budgets, not guarantees of peak RAM.
 */
export const MAX_ZIP_EXPANDED_BYTES = 100 * 1024 * 1024;
const MAX_ENTRIES = 4096;
const INVALID = {
  code: "extraction-failed",
  message:
    "El archivo comprimido contiene una estructura no válida o no compatible. Vuelve a guardarlo en tu equipo con su formato original.",
} as const;
const OVERSIZE = {
  code: "input-too-large",
  message:
    "El contenido descomprimido supera el presupuesto inicial de lectura. Divide el archivo o guarda una copia más pequeña en tu equipo.",
} as const;
type Refusal = typeof INVALID | typeof OVERSIZE;
type Entry = {
  local: number;
  start: number;
  end: number;
  compressedEnd: number;
  expanded: number;
  method: number;
  crc: number;
};
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let j = 0; j < 8; j++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
function crcUpdate(crc: number, bytes: Uint8Array): number {
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 255];
  return crc >>> 0;
}

/** Accept known timestamp/alignment extras only. Reject ZIP64 and alternate
 * filename metadata, avoiding different path/length interpretations. */
function extrasValid(v: DataView, start: number, end: number): boolean {
  let at = start;
  while (at < end) {
    if (at + 4 > end) return false;
    const id = v.getUint16(at, true),
      n = v.getUint16(at + 2, true);
    if (![0x5455, 0x000a, 0xa220].includes(id) || at + 4 + n > end) return false;
    at += 4 + n;
  }
  return at === end;
}

function inspect(bytes: Uint8Array, budget: number): Entry[] | Refusal {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (n: number) => v.getUint16(n, true),
    u32 = (n: number) => v.getUint32(n, true);
  // Require a single terminal directory without archive comments, prefixes or
  // hidden records. No multi-disk archives or ZIP64.
  const eocd = bytes.length - 22;
  if (
    eocd < 0 ||
    u32(eocd) !== 0x06054b50 ||
    u16(eocd + 20) !== 0 ||
    u16(eocd + 4) !== 0 ||
    u16(eocd + 6) !== 0
  )
    return INVALID;
  const count = u16(eocd + 10),
    length = u32(eocd + 12),
    central = u32(eocd + 16);
  if (count !== u16(eocd + 8) || count === 0) return INVALID;
  if (count > MAX_ENTRIES) return OVERSIZE;
  if (central + length !== eocd) return INVALID;
  const entries: Entry[] = [];
  const names = new Set<string>();
  let declared = 0,
    at = central;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (let i = 0; i < count; i++) {
    if (at + 46 > eocd || u32(at) !== 0x02014b50) return INVALID;
    const flags = u16(at + 8),
      method = u16(at + 10),
      crc = u32(at + 16),
      compressed = u32(at + 20),
      expanded = u32(at + 24);
    const n = u16(at + 28),
      x = u16(at + 30),
      c = u16(at + 32),
      local = u32(at + 42);
    const next = at + 46 + n + x + c;
    if (
      next > eocd ||
      n === 0 ||
      n > 1024 ||
      c !== 0 ||
      u16(at + 34) !== 0 ||
      (flags & ~0x080e) !== 0 ||
      (method !== 0 && method !== 8) ||
      (method === 0 && (flags & 6) !== 0) ||
      compressed === 0xffffffff ||
      expanded === 0xffffffff ||
      !extrasValid(v, at + 46 + n, at + 46 + n + x)
    )
      return INVALID;
    declared += expanded;
    if (declared > budget) return OVERSIZE;
    const nameBytes = bytes.subarray(at + 46, at + 46 + n);
    // OPC member paths are ASCII URI-like names. Do not accept ambiguous
    // alternate encodings, path traversal, NUL or platform separators.
    if (nameBytes.some((b) => b < 32 || b > 126)) return INVALID;
    const name = decoder.decode(nameBytes);
    const parts = name.replace(/\/$/, "").split("/");
    if (
      /[\\:%?#]/.test(name) ||
      parts.some((part) => part === "" || part === "." || part === "..") ||
      names.has(name.toLowerCase())
    )
      return INVALID;
    names.add(name.toLowerCase());
    if (
      local + 30 > central ||
      u32(local) !== 0x04034b50 ||
      u16(local + 6) !== flags ||
      u16(local + 8) !== method ||
      u16(local + 26) !== n
    )
      return INVALID;
    const localExtra = u16(local + 28),
      start = local + 30 + n + localExtra,
      end = start + compressed;
    if (
      end > central ||
      !extrasValid(v, local + 30 + n, start) ||
      nameBytes.some((b, j) => bytes[local + 30 + j] !== b)
    )
      return INVALID;
    const descriptor = (flags & 8) !== 0;
    const lc = u32(local + 14),
      ls = u32(local + 18),
      le = u32(local + 22);
    let recordEnd = end;
    if (descriptor) {
      if (
        (lc !== 0 && lc !== crc) ||
        (ls !== 0 && ls !== compressed) ||
        (le !== 0 && le !== expanded)
      )
        return INVALID;
      // Accept either standard 32-bit descriptor encoding, but not ZIP64.
      const signed = end + 16 <= central && u32(end) === 0x08074b50;
      const offset = end + (signed ? 4 : 0);
      if (
        offset + 12 > central ||
        u32(offset) !== crc ||
        u32(offset + 4) !== compressed ||
        u32(offset + 8) !== expanded
      )
        return INVALID;
      recordEnd = offset + 12;
    } else if (lc !== crc || ls !== compressed || le !== expanded) return INVALID;
    if (method === 0 && compressed !== expanded) return INVALID;
    entries.push({ local, start, end: recordEnd, compressedEnd: end, expanded, method, crc });
    at = next;
  }
  if (at !== eocd || !names.has("[content_types].xml")) return INVALID;
  entries.sort((a, b) => a.local - b.local);
  let next = 0;
  for (const entry of entries) {
    if (entry.local !== next) return INVALID;
    next = entry.end;
  }
  if (next !== central) return INVALID;
  return entries;
}

async function verifyEntry(bytes: Uint8Array, entry: Entry): Promise<boolean> {
  const end = entry.compressedEnd;
  let size = 0,
    crc = 0xffffffff;
  if (entry.method === 0) {
    const content = bytes.subarray(entry.start, end);
    return (
      content.length === entry.expanded &&
      (crcUpdate(crc, content) ^ 0xffffffff) >>> 0 === entry.crc
    );
  }
  // Feed limited compressed chunks. Backpressure and cancellation avoid
  // accumulating the complete expanded member in JS memory.
  let cursor = entry.start;
  const compressed = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (cursor === end) {
        controller.close();
        return;
      }
      const next = Math.min(cursor + 4096, end);
      controller.enqueue(bytes.slice(cursor, next));
      cursor = next;
    },
  });
  const reader = compressed.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > entry.expanded) return false;
      crc = crcUpdate(crc, value);
    }
    return size === entry.expanded && (crc ^ 0xffffffff) >>> 0 === entry.crc;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Checks both headers, offsets, aggregate declared expansion and actual
 * streamed expansion. No parser runs if the archive is ambiguous.
 * Unsupported streaming environments fail closed rather than skip validation.
 */
export async function zipAdmissionFailure(
  input: ArrayBuffer | Uint8Array,
  budget = MAX_ZIP_EXPANDED_BYTES
): Promise<Refusal | null> {
  try {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const layout = inspect(bytes, budget);
    if (!Array.isArray(layout)) return layout;
    for (const entry of layout) if (!(await verifyEntry(bytes, entry))) return INVALID;
    return null;
  } catch {
    return INVALID;
  }
}
