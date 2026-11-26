/** F-009: bounded structural admission for the OLE Compound File envelope
 * of legacy XLS. Not a BIFF parser, does not evaluate workbook content.
 * Reject inconsistent allocation metadata before SheetJS materializes streams.
 */
const FREE = 0xffffffff;
const END = 0xfffffffe;
const FAT = 0xfffffffd;
const DIFAT = 0xfffffffc;
const INVALID = {
  code: "extraction-failed",
  message:
    "El archivo XLS contiene una estructura interna no válida o no compatible. Vuelve a guardarlo en tu equipo como XLSX o XLS.",
} as const;

export function cfbAdmissionFailure(bytes: ArrayBuffer): typeof INVALID | null {
  try {
    const v = new DataView(bytes);
    const u16 = (at: number) => v.getUint16(at, true);
    const u32 = (at: number) => v.getUint32(at, true);
    if (bytes.byteLength < 512 || u32(0) !== 0xe011cfd0 || u32(4) !== 0xe11ab1a1) return INVALID;
    const version = u16(26);
    if (
      (version !== 3 && version !== 4) ||
      u16(28) !== 0xfffe ||
      u16(30) !== (version === 3 ? 9 : 12) ||
      u16(32) !== 6 ||
      u32(56) !== 4096
    )
      return INVALID;
    const sectorSize = version === 3 ? 512 : 4096;
    const sectorCount = bytes.byteLength / sectorSize - 1;
    if (!Number.isInteger(sectorCount) || sectorCount < 1) return INVALID;
    const validSector = (id: number) => id < sectorCount;
    const offset = (id: number) => (id + 1) * sectorSize;
    const fatCount = u32(44),
      directoryCount = u32(40),
      miniFatCount = u32(64),
      difatCount = u32(72);
    if (
      fatCount < 1 ||
      fatCount > sectorCount ||
      miniFatCount > sectorCount ||
      difatCount > sectorCount ||
      directoryCount > sectorCount ||
      (version === 3 && directoryCount !== 0)
    )
      return INVALID;
    const words = sectorSize / 4;
    if (fatCount * words < sectorCount) return INVALID;
    const fatIds: number[] = [];
    const used = new Set<number>();
    function takeFat(id: number): boolean {
      if (id === FREE) return true;
      if (!validSector(id) || used.has(id) || fatIds.length >= fatCount) return false;
      used.add(id);
      fatIds.push(id);
      return true;
    }
    for (let i = 0; i < 109; i++) if (!takeFat(u32(76 + i * 4))) return INVALID;
    let difatId = u32(68);
    const difatIds: number[] = [];
    for (let i = 0; i < difatCount; i++) {
      if (!validSector(difatId) || used.has(difatId)) return INVALID;
      used.add(difatId);
      difatIds.push(difatId);
      const at = offset(difatId);
      for (let j = 0; j < words - 1; j++) if (!takeFat(u32(at + j * 4))) return INVALID;
      difatId = u32(at + sectorSize - 4);
    }
    if (fatIds.length !== fatCount || difatId !== END) return INVALID;
    const nextSector = (id: number) =>
      u32(offset(fatIds[Math.floor(id / words)]) + (id % words) * 4);
    if (
      fatIds.some((id) => nextSector(id) !== FAT) ||
      difatIds.some((id) => nextSector(id) !== DIFAT)
    )
      return INVALID;

    // All traversals consume at most the physical number of sectors. Reject
    // cycles, overlapping chains and allocation lengths that disagree.
    function chain(first: number, expected?: number): number[] | null {
      const result: number[] = [];
      let id = first;
      while (id !== END) {
        if (
          !validSector(id) ||
          used.has(id) ||
          (expected !== undefined && result.length >= expected)
        )
          return null;
        used.add(id);
        result.push(id);
        id = nextSector(id);
      }
      return expected === undefined || result.length === expected ? result : null;
    }
    const directory = chain(u32(48), version === 4 ? directoryCount : undefined);
    const miniFat = chain(u32(60), miniFatCount);
    if (!directory?.length || !miniFat) return INVALID;
    const entries: { type: number; start: number; size: number; links: number[] }[] = [];
    for (const sector of directory) {
      for (let at = offset(sector); at < offset(sector) + sectorSize; at += 128) {
        const type = v.getUint8(at + 66);
        if (type === 0) {
          entries.push({ type, start: END, size: 0, links: [] });
          continue;
        }
        if (![1, 2, 5].includes(type)) return INVALID;
        const nameLength = u16(at + 64);
        if (nameLength < 2 || nameLength > 64 || nameLength % 2 !== 0) return INVALID;
        const size = u32(at + 120);
        if (u32(at + 124) !== 0 || size > bytes.byteLength) return INVALID;
        const links = [u32(at + 68), u32(at + 72), u32(at + 76)];
        if (type === 2 && links[2] !== FREE) return INVALID;
        entries.push({ type, start: u32(at + 116), size, links });
      }
    }
    const root = entries[0];
    if (
      !root ||
      root.type !== 5 ||
      root.links[0] !== FREE ||
      root.links[1] !== FREE ||
      entries.slice(1).some((e) => e.type === 5)
    )
      return INVALID;
    // Directory indices refer to physical slots, including unused ones.
    // Walk iteratively; cyclic/aliased or unreachable active nodes are refused.
    const seen = new Set<number>();
    const pending = [0];
    while (pending.length) {
      const id = pending.pop()!;
      const entry = entries[id];
      if (!entry || entry.type === 0 || seen.has(id)) return INVALID;
      seen.add(id);
      for (const link of entry.links) if (link !== FREE) pending.push(link);
    }
    if (entries.some((entry, id) => entry.type !== 0 && !seen.has(id))) return INVALID;
    if (root.size > 0 && !chain(root.start, Math.ceil(root.size / sectorSize))) return INVALID;
    const miniCount = Math.ceil(root.size / 64);
    if (miniCount > miniFat.length * words) return INVALID;
    const usedMini = new Set<number>();
    for (const entry of entries) {
      if (entry.type !== 2 || entry.size === 0) continue;
      if (entry.size >= 4096) {
        if (!chain(entry.start, Math.ceil(entry.size / sectorSize))) return INVALID;
      } else {
        let id = entry.start;
        for (let i = 0; i < Math.ceil(entry.size / 64); i++) {
          if (id >= miniCount || usedMini.has(id)) return INVALID;
          usedMini.add(id);
          id = u32(offset(miniFat[Math.floor(id / words)]) + (id % words) * 4);
        }
        if (id !== END) return INVALID;
      }
    }
    return null;
  } catch {
    return INVALID;
  }
}
