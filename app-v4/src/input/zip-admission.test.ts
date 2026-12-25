import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { zipAdmissionFailure } from "./zip-admission";

async function fixture(streamFiles = false) {
  const z = new JSZip();
  z.file("[Content_Types].xml", "<Types/>");
  z.file("word/document.xml", "A".repeat(2048));
  return z.generateAsync({ type: "uint8array", compression: "DEFLATE", streamFiles });
}
function records(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const central = v.getUint32(end + 16, true);
  let at = central;
  const entries = [];
  while (at < end) {
    entries.push({ central: at, local: v.getUint32(at + 42, true) });
    at += 46 + v.getUint16(at + 28, true) + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return { v, entries };
}
describe("F-009 OOXML archive admission", () => {
  it.each([false, true])(
    "accepts normal deflated archives including descriptors=%s",
    async (stream) => {
      expect(await zipAdmissionFailure(await fixture(stream))).toBeNull();
    }
  );
  it("rejects declared expansion above the budget without inflating", async () => {
    expect(await zipAdmissionFailure(await fixture(), 1024)).toMatchObject({
      code: "input-too-large",
    });
  });
  it("rejects a false low declaration even when both headers agree", async () => {
    const bytes = await fixture();
    const { v, entries } = records(bytes);
    const e = entries.at(-1)!;
    v.setUint32(e.central + 24, 32, true);
    v.setUint32(e.local + 22, 32, true);
    expect(await zipAdmissionFailure(bytes)).toMatchObject({ code: "extraction-failed" });
  });
  it("rejects central and local header disagreement", async () => {
    const bytes = await fixture();
    const { v, entries } = records(bytes);
    v.setUint32(entries.at(-1)!.local + 22, 1, true);
    expect(await zipAdmissionFailure(bytes)).toMatchObject({ code: "extraction-failed" });
  });
  it("rejects corrupt CRC even if headers agree", async () => {
    const bytes = await fixture();
    const { v, entries } = records(bytes);
    const e = entries.at(-1)!;
    v.setUint32(e.central + 16, 123, true);
    v.setUint32(e.local + 14, 123, true);
    expect(await zipAdmissionFailure(bytes)).toMatchObject({ code: "extraction-failed" });
  });
  it("rejects duplicate local offsets, encryption and truncation", async () => {
    const bytes = await fixture();
    const { v, entries } = records(bytes);
    v.setUint32(entries.at(-1)!.central + 42, entries[0].local, true);
    expect(await zipAdmissionFailure(bytes)).toMatchObject({ code: "extraction-failed" });
    const encrypted = await fixture();
    const r = records(encrypted);
    r.v.setUint16(r.entries[0].central + 8, 1, true);
    r.v.setUint16(r.entries[0].local + 6, 1, true);
    expect(await zipAdmissionFailure(encrypted)).toMatchObject({ code: "extraction-failed" });
    expect(await zipAdmissionFailure(encrypted.subarray(0, -1))).toMatchObject({
      code: "extraction-failed",
    });
  });
});
