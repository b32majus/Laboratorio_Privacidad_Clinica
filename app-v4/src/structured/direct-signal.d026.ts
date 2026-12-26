/** Shared bounded, value-free high-signal predicate. Used on originals
 * before raw preservation and again independently on the actual output.
 * Not a full NER pass or a certification of absence of identifiers. */
import { detectColumnContentSignals } from "./classification";

// Narrow, high-signal shapes only: not a second NER engine, not a claim of
// exhaustive detection. Reuse V4 scalar detectors for bounded text tokens.
export function hasDirectSignal(s: string, context: "raw" | "prepared-narrative" = "raw"): boolean {
  const tokens = s.match(/[\p{L}\p{N}.+_%@-]+/gu) ?? [];
  const separatedPhones =
    s.match(/(?:^|[^\p{L}\p{N}])(?:\+34[ .-]?)?[6789](?:[ .-]?\d){8}(?=$|[^\p{L}\p{N}])/gu) ?? [];
  // Explicit document/record labels with a bounded code: high-signal shapes
  // the detector may have missed. The value is never retained or reported.
  const labelledDocument =
    /(?:^|[^\p{L}\p{N}])(?:documento|dni|nif|nie)\s*:?\s*(?:[a-z]{0,3}[\s.\-]?)?\d(?:[\s.\-]?\d){6,}[a-z0-9/.\-]*/iu;
  const labelledRecord =
    /(?:^|[^\p{L}\p{N}])(?:nhc|n\.?h\.?c\.?|n[º°]?\s*historia(?:\s+cl[ií]nica)?|historia\s+cl[ií]nica|h\.?c\.?)\s*[:.\-]?\s*[a-z]{0,4}\d(?:[\s.\-]?\d){2,}[a-z0-9/.\-]*/iu;
  const labelledCard =
    /(?:^|[^\p{L}\p{N}])(?:cip|sip|tis|tsi|ts|tarjeta\s+sanitaria)(?:[ \t]+auton(?:ó|o\u0301?)mic[oa])?\s*[:.\-]?\s*[a-z]{0,4}[\s.\-]?\d(?:[\s.\-]?\d){5,15}[a-z0-9/.\-]*/iu;
  // Independent high-signal check on the actual output, not the detector's
  // inventory. A labelled multiword capitalized identity must not survive.
  // Numeric canonical patient pseudonyms do not match the letter-only field.
  const labelledName =
    /(?:^|[^\p{L}\p{N}])(?:nombre(?:[ \t]+y[ \t]+apellidos)?|paciente)[ \t]*:[ \t]*([^\r\n.;,:]{1,160})(?=[ \t]*(?:[\r\n.;,:]|$))/giu;
  const normalizedNames = s.normalize("NFC");
  const survivingName = Array.from(normalizedNames.matchAll(labelledName)).some((m) => {
    // A manual mask of the document label can sit beside the masked number.
    // Exclude that exact pair only in a prepared narrative document field.
    // Raw cells and independent document/contact scans stay unchanged.
    if (
      (/^(?:DNI|NIE|PASAPORTE) XXX$/u.test(m[1].trim()) ||
        (context === "prepared-narrative" && m[1].trim() === "XXX XXX")) &&
      /^[ \t]paciente[ \t]*:/iu.test(m[0]) &&
      /(?:^|[^\p{L}\p{N}])documento[ \t]+del[ \t]*$/iu.test(
        normalizedNames.slice(Math.max(0, m.index - 40), m.index)
      )
    )
      return false;
    const words = m[1].trim().split(/[ \t]+/);
    if (words.length < 2 || words.length > 6) return false;
    const names = words.filter((word) => !/^(?:de|del|la|las|los|y|i)$/iu.test(word));
    if (/^(?:no|sin|ninguno|ninguna|desconocido|desconocida)$/iu.test(names[0] ?? "")) return false;
    return (
      names.length >= 2 &&
      names.every((word) => /^\p{Lu}[\p{L}\p{M}]+(?:[-'’]\p{Lu}[\p{L}\p{M}]+)*$/u.test(word))
    );
  });
  // Independently inspect the output, including manually edited text.
  // Only a bounded code in an explicit identity context is a direct signal.
  const labelledIdentityCode =
    /(?:^|[^\p{L}\p{N}])(?:(?:c[oó]digo|identificador|id)[ \t]+(?:(?:de|del)[ \t]+(?:la[ \t]+)?)?(?:centro|profesional|paciente)|(?:centro|profesional)[ \t]+fictici[oa]|paciente[ \t]+identificad[oa][ \t]+como|n[uú]mero[ \t]+de[ \t]+colegiad[oa])(?:[ \t]*[:\-][ \t]*|[ \t]+)(?=[a-z0-9_/-]{4,64}(?![a-z0-9_/-]))(?=[a-z0-9_/-]*\d)[a-z0-9]+(?:[_/-][a-z0-9]+)*(?![\p{L}\p{N}_/-])/iu;
  // Inspect the actual artifact independently of the detector inventory.
  // Punctuation around a labelled identity and nearby clinical measurements
  // cannot authorize retaining initials. Explicit expansion of a clinical
  // abbreviation removes the ambiguous original rather than waiving it.
  const labelledInitials =
    /(?<![\p{L}\p{N}])(?:paciente|nombre(?:[ \t]+y[ \t]+apellidos)?|(?:dr\.|dra\.)|profesional)[\p{Zs}\t\p{Ps}\p{Pe}\p{Pi}\p{Pf}\p{Pd}:/"']+((?:\p{L}\p{M}*\.[\p{Zs}\t]*){1,3}\p{L}\p{M}*\.)(?![\p{Zs}\t]*\p{L}\p{M}*\.)(?=$|[\p{Zs}\t\r\n\p{P}])/giu;
  const survivingInitials = Array.from(s.normalize("NFC").matchAll(labelledInitials)).some((m) =>
    /^(?:\p{Lu}\p{M}*\.[\p{Zs}\t]*){1,3}\p{Lu}\p{M}*\.$/u.test(m[1])
  );
  const labelledPassport =
    /(?:^|[^\p{L}\p{N}])(?:pasaporte|passport)(?:[ \t]+(?:fictici[oa]|n[úu]mero|n[º°]|number))?[ \t]*[:.\-]?[ \t]*(?=[A-Z0-9/-]{5,40}(?![A-Z0-9/-]))(?=[A-Z0-9/-]*\d)[A-Z0-9]+(?:[-/][A-Z0-9]+)*(?![\p{L}\p{N}/-])/iu;
  return (
    survivingName ||
    survivingInitials ||
    labelledIdentityCode.test(s.normalize("NFC")) ||
    labelledPassport.test(s) ||
    separatedPhones.length > 0 ||
    tokens.some((t) =>
      detectColumnContentSignals(t.replace(/[.]+$/u, "")).some(
        (k) => k === "dni-nie-like" || k === "email-like" || k === "phone-like"
      )
    ) ||
    labelledDocument.test(s) ||
    labelledRecord.test(s) ||
    labelledCard.test(s)
  );
}
