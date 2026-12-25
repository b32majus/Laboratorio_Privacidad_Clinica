import { describe, expect, it } from "vitest";
import {
  applyDecision,
  createReviewSession,
  canFinalize,
  type ReviewSession,
} from "./review-domain";
import {
  previewTextIdentityGroup,
  confirmTextIdentityGroup,
  undoTextIdentityGroup,
  getTextIdentityGroups,
  assertTextIdentityDecisionAllowed,
  assertTextIdentityManualAllowed,
} from "./text-identity.d026";
import { buildConfidentialAudit, isConfidentialAudit } from "../output/confidential-audit";
import { serializeConfidentialAudit } from "../output/confidential-audit-serializer";
import { buildSafeOutput } from "../output/safe-output";
const source =
  "NHC: 00012345. Nombre: Persona Ficticia. NHC: 00067890. Nombre: Persona Ficticia. NHC: 00012345. Control clínico estable.";
const fixture = () => {
  let cursor = 0;
  return createReviewSession({
    originalText: source,
    detections: [
      "NHC: 00012345",
      "Persona Ficticia",
      "NHC: 00067890",
      "Persona Ficticia",
      "NHC: 00012345",
    ].map((value, i) => {
      const start = source.indexOf(value, cursor);
      cursor = start + value.length;
      return {
        type: i % 2 ? "NOMBRE" : "IDENTIFICADOR",
        subtype: i % 2 ? "paciente" : "nhc",
        start,
        end: cursor,
        proposed: i % 2 ? "Paciente 1" : "",
      };
    }),
  });
};
const selection = (s: ReviewSession, indices: number[], prefix?: string) => ({
  referenceId: s.detections[indices[0]].id,
  memberIds: indices.map((i) => s.detections[i].id),
  prefix,
});
const commit = (s: ReviewSession, indices: number[], prefix?: string) => {
  const input = selection(s, indices, prefix);
  const preview = previewTextIdentityGroup(s, input, "standard");
  return confirmTextIdentityGroup(s, s, input, "standard", preview.code);
};
describe("D026 D4a explicit identity authority", () => {
  it("previews without deciding, links exact selected occurrences only, never merges homonyms", () => {
    const s = fixture(),
      input = selection(s, [0, 1, 4]);
    const preview = previewTextIdentityGroup(s, input, "standard");
    expect(preview.code).toBe("PAC_001");
    expect(s.decisions).toEqual({});
    const a = confirmTextIdentityGroup(s, s, input, "standard", preview.code);
    expect(getTextIdentityGroups(a)).toEqual([
      expect.objectContaining({
        code: "PAC_001",
        referenceId: input.referenceId,
        memberIds: input.memberIds,
        confirmed: true,
      }),
    ]);
    expect(a.decisions[s.detections[0].id]).toMatchObject({ status: "modified", replacement: "" });
    expect(a.decisions[s.detections[1].id]).toMatchObject({
      status: "modified",
      replacement: "PAC_001",
    });
    expect(a.decisions[s.detections[4].id]).toMatchObject({ replacement: "" });
    expect(a.decisions[s.detections[3].id]).toBeUndefined();
    expect(canFinalize(a)).toBe(false);
    const b = commit(a, [2, 3]);
    expect(getTextIdentityGroups(b).map((x) => x.code)).toEqual(["PAC_001", "PAC_002"]);
    expect(buildSafeOutput(b)).toEqual({
      kind: "safe-output",
      text: expect.stringContaining("Control clínico estable"),
    });
    const safe = JSON.stringify(buildSafeOutput(b));
    expect(safe).not.toMatch(/00012345|00067890|Persona Ficticia|referenceId|memberIds/);
    expect(safe).toContain("PAC_001");
    expect(safe).toContain("PAC_002");
  });
  it("rejects stale, duplicated, conflicting, partial or unsupported selections", () => {
    const s = fixture(),
      input = selection(s, [0, 1]);
    expect(() => confirmTextIdentityGroup(fixture(), s, input, "standard", "PAC_001")).toThrow();
    expect(() => confirmTextIdentityGroup(s, s, input, "standard", "PAC_999")).toThrow();
    for (const indices of [[0], [1, 3], [0, 1, 2], [0, 1, 1]])
      expect(() => previewTextIdentityGroup(s, selection(s, indices), "standard")).toThrow();
    for (const policy of ["strict", "external-ai", "longitudinal-research", "unknown"])
      expect(() => previewTextIdentityGroup(s, input, policy)).toThrow();
    const a = commit(s, [0, 1]);
    expect(() => previewTextIdentityGroup(a, selection(a, [4, 3]), "standard")).toThrow();
    expect(() => previewTextIdentityGroup(a, input, "standard")).toThrow();
    expect(() => previewTextIdentityGroup(s, selection(s, [0, 1], "=bad"), "standard")).toThrow();
  });
  it("uses the existing prefix vocabulary, avoids pre-existing replacement and original tokens", () => {
    const s = fixture(),
      a = applyDecision(s, s.detections[3].id, "modified", { replacement: "EST_001" });
    expect(previewTextIdentityGroup(a, selection(a, [0, 1], "est"), "standard").code).toBe(
      "EST_002"
    );
    const other = createReviewSession({
      originalText: "PAC_001. " + source,
      detections: s.detections.map((d) => ({ ...d, start: d.start + 9, end: d.end + 9 })),
    });
    expect(previewTextIdentityGroup(other, selection(other, [0, 1]), "standard").code).toBe(
      "PAC_002"
    );
  });
  it("refuses manual, low-confidence, overlapping, incomplete NHC and nonpatient names", () => {
    for (const extras of [
      { source: "manual" as const },
      { lowConfidence: true },
      { requiresReview: false },
      { subtype: "profesional" },
    ]) {
      const s = fixture(),
        bad = createReviewSession({
          originalText: s.originalText,
          detections: s.detections.map((d, i) => (i === 1 ? { ...d, ...extras } : d)),
        });
      expect(() => previewTextIdentityGroup(bad, selection(bad, [0, 1]), "standard")).toThrow();
    }
    const source = "NHC: 2024/089756. Nombre: Ficticio";
    const bad = createReviewSession({
      originalText: source,
      detections: [
        { type: "IDENTIFICADOR", subtype: "nhc", start: 0, end: 9, proposed: "" },
        {
          type: "NOMBRE",
          subtype: "paciente",
          start: 25,
          end: source.length,
          proposed: "Paciente 1",
        },
      ],
    });
    expect(() => previewTextIdentityGroup(bad, selection(bad, [0, 1]), "standard")).toThrow();
  });
  it("undo is atomic and individual mutation or overlapping manual addition is rejected", () => {
    const s = fixture(),
      a = commit(s, [0, 1, 4]),
      b = commit(a, [2, 3]);
    expect(() =>
      assertTextIdentityDecisionAllowed(b, s.detections[1].id, "modified", { replacement: "otro" })
    ).toThrow();
    expect(() => assertTextIdentityDecisionAllowed(b, s.detections[0].id, "pending")).toThrow();
    expect(() => assertTextIdentityManualAllowed(b, { start: 1, end: 3 })).toThrow();
    expect(() => undoTextIdentityGroup(b, a, "PAC_001", "standard")).toThrow();
    const undone = undoTextIdentityGroup(b, b, "PAC_001", "standard");
    expect(getTextIdentityGroups(undone).map((x) => x.code)).toEqual(["PAC_002"]);
    for (const i of [0, 1, 4]) expect(undone.decisions[s.detections[i].id]).toBeUndefined();
    expect(undone.decisions[s.detections[3].id]).toMatchObject({ replacement: "PAC_002" });
    expect(canFinalize(undone)).toBe(false);
  });
  it("keeps typed confirmed relation only in Confidential and rejects inconsistent audit", () => {
    const s = fixture(),
      a = commit(s, [0, 1, 4]);
    const audit = buildConfidentialAudit(a);
    expect(audit.identityGroups).toEqual(getTextIdentityGroups(a));
    expect(isConfidentialAudit(audit)).toBe(true);
    const serialized = serializeConfidentialAudit(audit);
    expect(serialized).toContain("PAC_001");
    expect(serialized).toContain("00012345");
    expect(serialized).toContain("Identity correspondence");
    expect(
      isConfidentialAudit({
        ...audit,
        identityGroups: [{ ...audit.identityGroups![0], code: "PAC_999" }],
      })
    ).toBe(false);
    expect(
      isConfidentialAudit({
        ...audit,
        identityGroups: [{ ...audit.identityGroups![0], referenceId: s.detections[1].id }],
      })
    ).toBe(false);
    expect(buildConfidentialAudit(s)).not.toHaveProperty("identityGroups");
    const corrupt = applyDecision(a, s.detections[1].id, "modified", { replacement: "wrong" });
    expect(() => buildConfidentialAudit(corrupt)).toThrow();
  });
});

describe("D4a integrity edge cases", () => {
  it("last undo removes metadata entirely and preserves pending status", () => {
    const s = fixture(),
      a = commit(s, [0, 1]);
    const next = undoTextIdentityGroup(a, a, "PAC_001", "standard");
    expect(next).not.toHaveProperty("identityGroups");
    expect(next.decisions).toEqual({});
    expect(getTextIdentityGroups(next)).toEqual([]);
    expect(buildConfidentialAudit(next)).not.toHaveProperty("identityGroups");
  });
  it("rejects a selected span overlapped by any unselected detection", () => {
    const s = fixture(),
      bad = createReviewSession({
        originalText: s.originalText,
        detections: [
          ...s.detections,
          {
            type: "NOMBRE",
            subtype: "paciente",
            start: s.detections[1].start + 1,
            end: s.detections[1].end,
            proposed: "Paciente 2",
          },
        ],
      });
    expect(() => previewTextIdentityGroup(bad, selection(bad, [0, 1]), "standard")).toThrow();
  });
  it("protects a group's code from other individual replacements and prefix collisions", () => {
    const s = fixture(),
      a = commit(s, [0, 1]);
    expect(() =>
      assertTextIdentityDecisionAllowed(a, s.detections[3].id, "modified", {
        replacement: "otro pac_001",
      })
    ).toThrow();
    const preview = previewTextIdentityGroup(a, selection(a, [2, 3], "XPAC"), "standard");
    expect(preview.code).toBe("XPAC_002");
    expect(() =>
      confirmTextIdentityGroup(a, a, selection(a, [2, 3], "XPAC"), "standard", preview.code)
    ).not.toThrow();
  });
  it.each(["NHC-", "NHC:", "N.H.C. -", "Historia clínica:"])(
    "supports an exact code-only NHC after %s without weakening identity boundaries",
    (label) => {
      const code = "00092145";
      const name = "Persona Ficticia";
      const text = label + " " + code + ". Nombre: " + name + ".";
      const start = text.indexOf(code);
      const nameStart = text.indexOf(name);
      const make = (end: number) =>
        createReviewSession({
          originalText: text,
          detections: [
            { type: "IDENTIFICADOR", subtype: "nhc", start, end, proposed: "" },
            {
              type: "NOMBRE",
              subtype: "paciente",
              start: nameStart,
              end: nameStart + name.length,
              proposed: "Paciente 1",
            },
          ],
        });
      const valid = make(start + code.length);
      expect(previewTextIdentityGroup(valid, selection(valid, [0, 1]), "standard").code).toBe(
        "PAC_001"
      );
      const partial = make(start + code.length - 1);
      expect(() =>
        previewTextIdentityGroup(partial, selection(partial, [0, 1]), "standard")
      ).toThrow();
    }
  );
  it("accepts an exact code-only NHC with explicit label and rejects partial captures", () => {
    const text = "NHC: 00012345. Persona Ficticia.";
    const make = (end: number) =>
      createReviewSession({
        originalText: text,
        detections: [
          { type: "IDENTIFICADOR", subtype: "nhc", start: 5, end, proposed: "" },
          { type: "NOMBRE", subtype: "paciente", start: 15, end: 31, proposed: "Paciente 1" },
        ],
      });
    const valid = make(13);
    expect(previewTextIdentityGroup(valid, selection(valid, [0, 1]), "standard").code).toBe(
      "PAC_001"
    );
    expect(() => buildConfidentialAudit(commit(valid, [0, 1]))).not.toThrow();
    const partial = make(12);
    expect(() =>
      previewTextIdentityGroup(partial, selection(partial, [0, 1]), "standard")
    ).toThrow();
  });
});
