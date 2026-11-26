import { describe, expect, it } from "vitest";
import { ENCODING_REFUSAL_ES, localizeDomainErrorMessage } from "./domain-message-labels";

/** REC-12 F9: exact typed messages remain factual; only the professional imperative changes. */
describe("REC-12 F9 professional Spanish typed error mapping", () => {
  it("empty text offers an actionable Spanish instruction", () => {
    expect(
      localizeDomainErrorMessage("Pasted text is empty; provide text before creating a job.")
    ).toBe("El texto pegado está vacío; escribe o pega texto antes de crear el trabajo.");
  });

  it("unsupported DOC files keep the true formats and correct second-person instruction", () => {
    expect(
      localizeDomainErrorMessage(
        'Legacy Word ".doc" files are not supported; convert the document to DOCX or TXT and try again. Supported types: TXT, PDF, DOCX.'
      )
    ).toBe(
      'Los archivos heredados de Word ".doc" no son compatibles; convierte el documento a DOCX o TXT e inténtalo de nuevo. Formatos admitidos: TXT, PDF, DOCX.'
    );
  });

  it("input size preserves exact bounds and does not promise an unsafe retry", () => {
    expect(
      localizeDomainErrorMessage(
        "Input text is 4001 characters; this build supports up to 4000 characters per document. Split the text into parts of at most 4000 characters and process each part as its own job."
      )
    ).toBe(
      "El texto de entrada tiene 4001 caracteres; esta versión admite hasta 4000 caracteres por documento. Divide el texto en partes de como máximo 4000 caracteres y procesa cada parte como su propio trabajo."
    );
  });

  it("ambiguous spreadsheet header preserves sheet identity and the human choice", () => {
    expect(
      localizeDomainErrorMessage(
        'The worksheet "Hoja F9" has no clear header row in the first 5 rows. Choose the header row explicitly.'
      )
    ).toBe(
      'La hoja "Hoja F9" no tiene una fila de encabezado clara en las primeras 5 filas. Elige la fila de encabezado explícitamente.'
    );
  });

  it("RC-B 01: an oversized worksheet states the measured and supported cells in Spanish", () => {
    expect(
      localizeDomainErrorMessage(
        "The selected worksheet declares 1001000 cells (1001 rows × 1000 columns); this build supports at most 1000000 cells per sheet. Select a smaller range or split the table into parts."
      )
    ).toBe(
      "La hoja seleccionada declara 1001000 celdas (1001 filas × 1000 columnas); esta versión admite como máximo 1000000 celdas por hoja. Selecciona un rango más pequeño o divide la tabla en partes."
    );
  });

  it("RC-B 01: an invalid worksheet range is refused, never read partially", () => {
    expect(
      localizeDomainErrorMessage(
        "The selected Excel sheet declares an invalid used range: its coordinates must be whole, non-negative and ordered inside the Excel limits of 1048576 rows × 16384 columns. The sheet is refused instead of being read partially. Re-export the sheet or correct its used range."
      )
    ).toContain("Se rechaza la hoja en lugar de leerla parcialmente");
  });

  it("RC-B 01: an unauthorized text encoding is refused with a local UTF-8 remedy", () => {
    expect(
      localizeDomainErrorMessage(
        "The text file is not valid UTF-8 or valid UTF-16 with a byte-order mark; it may have been saved in a legacy encoding such as CP1252. Save it as UTF-8 and try again."
      )
    ).toBe("El archivo no usa una codificación de texto admitida. " + ENCODING_REFUSAL_ES);
    expect(ENCODING_REFUSAL_ES).toContain("UTF-8");
    // The remedy never claims a character was replaced or that a guess was made.
    expect(ENCODING_REFUSAL_ES).toContain("No se ha convertido ni sustituido ningún carácter");
  });

  it("RC-B 01: a partially covered PDF names its pages and offers local remedies only", () => {
    expect(
      localizeDomainErrorMessage(
        "The PDF has extractable text, but page 2 contains visual content that cannot be verified (an image or image mask). Part of the document may hold clinical content outside the text layer. Use the original document with a complete text layer, or convert it to text locally before creating a job."
      )
    ).toBe(
      "El PDF combina texto extraíble con contenido visual que no se puede verificar en la página 2: puede haber información clínica fuera de la capa de texto. Usa el original con una capa de texto completa o conviértelo a texto en tu equipo antes de crear el trabajo."
    );
    expect(
      localizeDomainErrorMessage(
        "The PDF has extractable text, but pages 1, 3 contain visual content that cannot be verified (an image or image mask). Part of the document may hold clinical content outside the text layer. Use the original document with a complete text layer, or convert it to text locally before creating a job."
      )
    ).toContain("en las páginas 1, 3");
  });

  it("multiple header rows preserve actual row numbers, not a fabricated choice", () => {
    expect(
      localizeDomainErrorMessage(
        'The worksheet "Hoja 2" has several rows that look like headers (row 1, row 3). Choose the header row explicitly; the first row is never assumed.'
      )
    ).toBe(
      'La hoja "Hoja 2" tiene varias filas que parecen encabezados (fila 1, fila 3). Elige la fila de encabezado explícitamente; nunca se presupone la primera fila.'
    );
  });

  it("explains ambiguous or malformed CSV to a user in professional Spanish", () => {
    expect(
      localizeDomainErrorMessage(
        "The CSV separator is ambiguous; check the header and choose an unambiguous file."
      )
    ).toBe(
      "No se puede identificar con seguridad el separador del CSV. Revisa la fila de encabezados y utiliza un archivo sin ambigüedad."
    );
    expect(localizeDomainErrorMessage("The CSV contains malformed quoted fields.")).toBe(
      "El CSV contiene campos entrecomillados incorrectos. Corrige el archivo antes de continuar."
    );
    expect(localizeDomainErrorMessage("A CSV row has more columns than the header.")).toBe(
      "Una fila del CSV contiene más columnas que la cabecera. Corrige el archivo antes de continuar."
    );
  });

  it("unknown domain errors remain unchanged, not translated or swallowed", () => {
    expect(localizeDomainErrorMessage("NEW_TYPED_REASON_UNRECOGNISED_F9")).toBe(
      "NEW_TYPED_REASON_UNRECOGNISED_F9"
    );
  });
});

it("F-015 explains a failed local start in Spanish without claiming offline availability", () => {
  const text = localizeDomainErrorMessage(
    "Processing did not complete and its outcome could not be established. Retry, or split the input into smaller parts and try again."
  );
  expect(text).toMatch(/No se pudo completar el procesamiento local/);
  expect(text).toMatch(/recursos/);
  expect(text).not.toContain("Processing did not");
});
it.each([
  'The TXT file "SYNTH_PRIVATE_FILENAME.txt" could not be read.',
  'The DOCX file "SYNTH_PRIVATE_FILENAME.docx" could not be parsed; it may be corrupt or not a valid DOCX document.',
  'The structured file "SYNTH_PRIVATE_FILENAME.xlsx" could not be read.',
  "The Excel reader could not be loaded: SYNTH_PRIVATE_FILENAME",
])("F-027 does not reproduce filename or raw parser cause in a diagnostic", (message) => {
  expect(localizeDomainErrorMessage(message)).not.toContain("SYNTH_PRIVATE_FILENAME");
});
