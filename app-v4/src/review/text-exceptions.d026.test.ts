import { describe, expect, it } from "vitest";
import { createReviewSession, applyDecision, getFinalText } from "./review-domain";
import {
  textExceptionGroups,
  eligibleDirectDeletionIds,
  eligibleSelectedProposalIds,
  confirmSelectedTextProposals,
  confirmDirectDeletions,
  nextExceptionPending,
} from "./text-exceptions.d026";

function fixture() {
  return createReviewSession({
    sessionId: "d026-synthetic",
    originalText: "AAA BBB CCC DDD EEE FFF GGG HHH III JJJ",
    detections: [
      { type: "IDENTIFICADOR", subtype: "dni", start: 0, end: 3, proposed: "" },
      { type: "NOMBRE", subtype: "paciente", start: 4, end: 7, proposed: "Paciente 1" },
      { type: "IDENTIFICADOR", subtype: "email", start: 8, end: 11, proposed: "" },
      { type: "IDENTIFICADOR", subtype: "nhc", start: 12, end: 15, proposed: "" },
      {
        type: "IDENTIFICADOR",
        subtype: "telefono",
        start: 16,
        end: 19,
        proposed: "",
        lowConfidence: true,
      },
      { type: "IDENTIFICADOR", subtype: "nie", start: 20, end: 23, proposed: "", source: "manual" },
      { type: "IDENTIFICADOR", subtype: "direccion", start: 24, end: 27, proposed: "" },
      { type: "SOSPECHOSO", start: 25, end: 27, proposed: "[dato]" },
      { type: "EDAD", start: 28, end: 31, proposed: "40–49 años" },
      {
        type: "IDENTIFICADOR",
        subtype: "tarjeta_sanitaria",
        start: 32,
        end: 35,
        proposed: "[documento]",
      },
      { type: "NOMBRE", start: 36, end: 39, proposed: "Persona" },
    ],
  });
}
describe("D026 narrative exception authority", () => {
  it("groups every detection exactly once without inventing identity or hiding uncertain items", () => {
    const s = fixture(),
      g = textExceptionGroups(s);
    expect(g.flatMap((x) => x.detections.map((d) => d.id)).sort()).toEqual(
      s.detections.map((d) => d.id).sort()
    );
    expect(g.find((x) => x.category === "direct")?.detections.map((d) => d.id)).toEqual(
      [0, 2, 6, 9].map((i) => s.detections[i].id)
    );
    expect(g.find((x) => x.category === "uncertain")?.detections.map((d) => d.id)).toContain(
      s.detections[10].id
    );
    expect(g.find((x) => x.category === "uncertain")?.detections.map((d) => d.id)).toContain(
      s.detections[4].id
    );
  });
  it("permits only pending nonoverlapping engine direct deletions with an exact empty proposal", () => {
    const s = fixture(),
      ids = eligibleDirectDeletionIds(s);
    expect(ids).toEqual([s.detections[0].id, s.detections[2].id]);
    const next = confirmDirectDeletions(s, s, ids);
    expect(Object.keys(s.decisions)).toEqual([]);
    expect(Object.keys(next.decisions)).toEqual(ids);
    expect(next.decisions[ids[0]].status).toBe("accepted");
    expect(next.detections).toBe(s.detections);
    expect(() => getFinalText(next)).toThrow();
    for (const invalid of [
      [],
      [ids[0], ids[0]],
      [ids[0], s.detections[3].id],
      [ids[0], s.detections[4].id],
      [ids[0], s.detections[5].id],
      [ids[0], s.detections[6].id],
      [ids[0], s.detections[9].id],
      [ids[0], "missing"],
    ])
      expect(() => confirmDirectDeletions(s, s, invalid)).toThrow();
    expect(Object.keys(s.decisions)).toEqual([]);
    expect(() => confirmDirectDeletions(next, s, ids)).toThrow();
    expect(() => confirmDirectDeletions(next, next, ids)).toThrow();
  });
  it("advances in category before moving to the next pending category, wraps and ends without deciding", () => {
    const s = fixture(),
      a = s.detections[0].id,
      b = s.detections[2].id;
    const next = applyDecision(s, a, "accepted");
    expect(nextExceptionPending(next, a)).toBe(b);
    const both = confirmDirectDeletions(s, s, [a, b]);
    expect(nextExceptionPending(both, b)).toBe(s.detections[6].id);
    let complete = s;
    for (const d of s.detections) complete = applyDecision(complete, d.id, "accepted");
    expect(nextExceptionPending(complete, a)).toBeNull();
  });
});

describe("B1 · selected compatible proposals", () => {
  it("accepts independent identity proposals without creating a group or touching other decisions", () => {
    const s = fixture(),
      ids = [s.detections[1].id, s.detections[3].id];
    expect(eligibleSelectedProposalIds(s)).toEqual(expect.arrayContaining(ids));
    const next = confirmSelectedTextProposals(s, s, ids, "accept");
    expect(Object.keys(next.decisions)).toEqual(ids);
    expect(next.identityGroups).toBeUndefined();
    expect(next.detections).toBe(s.detections);
    expect(next.decisions[ids[0]].status).toBe("accepted");
    expect(next.decisions[ids[1]].status).toBe("accepted");
    expect(() => confirmSelectedTextProposals(next, s, ids, "accept")).toThrow();
    expect(() => confirmSelectedTextProposals(next, next, ids, "accept")).toThrow();
    const removed = confirmSelectedTextProposals(s, s, ids, "delete");
    expect(removed.decisions[ids[0]]).toEqual({ status: "modified", replacement: "" });
    expect(removed.decisions[ids[1]].status).toBe("accepted");
    expect(s.decisions).toEqual({});
  });
  it("rejects mixed categories, low-confidence, manual, overlap, age, missing and duplicates atomically", () => {
    const s = fixture(),
      id = s.detections[1].id;
    for (const ids of [
      [],
      [id, id],
      [id, "missing"],
      ...[0, 4, 5, 6, 7, 8, 9, 10].map((i) => [id, s.detections[i].id]),
    ]) {
      expect(() => confirmSelectedTextProposals(s, s, ids, "accept")).toThrow();
      expect(s.decisions).toEqual({});
    }
  });
});
