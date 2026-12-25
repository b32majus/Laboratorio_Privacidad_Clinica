/** Human confidential report. Validated audit input only; never Safe text.
 * All generation is local, no remote fonts, storage or transmission. */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  isConfidentialAudit,
  type ConfidentialAudit,
  type ConfidentialAuditEntry,
} from "./confidential-audit";
import { CONFIDENTIAL_AUDIT_WARNING_LINE } from "./confidential-audit-serializer";
import { isReferenceKind, REFERENCE_LABELS } from "../review/text-identity.d026";
import { packWordprocessingDocument } from "./word-package";
import { findPdfRepresentationError } from "./pdf-builder";
import type { PrivacyPolicyId } from "../domain/job";

type Block =
  | { kind: "title" | "heading" | "notice" | "paragraph"; text: string }
  | {
      kind: "table";
      headers: readonly string[];
      rows: readonly (readonly string[])[];
      widths: readonly number[];
    };
type Report = readonly Block[];
const policyLabels: Record<PrivacyPolicyId, string> = {
  standard: "Estándar",
  "external-ai": "IA externa",
  "longitudinal-research": "Investigación longitudinal",
  strict: "Estricta",
};
const labels: Record<string, string> = {
  dni: "DNI",
  nie: "NIE",
  nhc: "Número de historia clínica",
  telefono: "Teléfono",
  email: "Correo electrónico",
  pasaporte: "Pasaporte",
  tarjeta_sanitaria: "Tarjeta sanitaria",
  nuss: "Número de Seguridad Social",
  paciente: "Nombre del paciente",
  profesional: "Profesional sanitario",
  direccion: "Dirección",
  ciudad: "Localidad",
  codigo_postal: "Código postal",
  codigo_identidad: "Identificador",
  iniciales_identificativas: "Iniciales identificativas",
};
const statusLabels: Record<string, string> = {
  accepted: "Propuesta aceptada",
  modified: "Modificado",
  restored: "Original conservado",
  pending: "Pendiente",
  "not-required": "No requiere revisión",
};
export const CONFIDENTIAL_REPORT_WARNING =
  "CONFIDENCIAL. Contiene valores identificativos originales. Uso interno autorizado. Conservar separado del resultado preparado.";
const literal = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
function dataLabel(e: ConfidentialAuditEntry): string {
  if (e.subtype && Object.hasOwn(labels, e.subtype)) return labels[e.subtype];
  return e.type + (e.subtype ? " / " + e.subtype : "");
}
function deleted(e: ConfidentialAuditEntry) {
  return (
    (e.status === "accepted" || e.status === "modified") &&
    (e.replacement === "" || e.deletionMarked === true)
  );
}
function pseudo(a: ConfidentialAudit, e: ConfidentialAuditEntry) {
  return (
    a.identityGroups?.some(
      (g) => g.memberIds.includes(e.detectionId) && e.replacement === g.code
    ) ?? false
  );
}
function treatment(
  a: ConfidentialAudit,
  e: ConfidentialAuditEntry,
  literal: (value: string) => string
) {
  if (deleted(e)) return e.deletionMarked ? "Eliminado - XXX" : "Eliminado (sin marcador)";
  if (pseudo(a, e)) return "Seudonimizado - " + e.replacement;
  if (e.status === "pending" || e.status === "not-required" || e.status === "restored")
    return statusLabels[e.status];
  return e.replacement === e.original
    ? "Sin cambio"
    : "Sustituido por: " + literal(e.replacement ?? "");
}
export function buildConfidentialReport(
  audit: ConfidentialAudit,
  policy?: PrivacyPolicyId
): Report {
  return reportBlocks(audit, policy, literal);
}

function reportBlocks(
  audit: ConfidentialAudit,
  policy: PrivacyPolicyId | undefined,
  literal: (value: string) => string
): Report {
  if (!isConfidentialAudit(audit)) throw Error("Auditoría confidencial no válida");
  const t = audit.trace;
  const removed = audit.mapping.filter(deleted).length;
  const pseudonymized = audit.mapping.filter((e) => pseudo(audit, e)).length;
  const blocks: Block[] = [
    { kind: "paragraph", text: "LABORATORIO DE PRIVACIDAD CLÍNICA" },
    { kind: "title", text: "Informe de auditoría" },
    { kind: "notice", text: CONFIDENTIAL_REPORT_WARNING },
    ...(policy
      ? [{ kind: "paragraph" as const, text: "Política del trabajo: " + policyLabels[policy] }]
      : []),
    { kind: "heading", text: "Resumen del tratamiento" },
    {
      kind: "table",
      headers: ["Indicador", "Número"],
      widths: [0.76, 0.24],
      rows: [
        ["Hallazgos totales", String(t.total)],
        ["Revisados expresamente", String(t.accepted + t.modified + t.restored)],
        ["Eliminaciones", String(removed)],
        ["Seudonimizaciones de identidad", String(pseudonymized)],
        ["Originales conservados", String(t.restored)],
        ["Pendientes", String(t.pending)],
        ["Detecciones manuales", String(t.manual)],
      ],
    },
    {
      kind: "paragraph",
      text: t.canFinalize
        ? "Revisión completa. La revisión no equivale a una certificación de anonimización."
        : "Revisión no completada. Este informe no autoriza la salida del resultado.",
    },
  ];
  if (audit.visitHeadingCount)
    blocks.push({
      kind: "paragraph",
      text: `Se han numerado ${audit.visitHeadingCount} encabezados de visita tras confirmación del usuario (orden del texto, no cronología inferida).`,
    });
  if (audit.identityGroups?.length) {
    blocks.push(
      { kind: "heading", text: "Correspondencias de identidad" },
      {
        kind: "table",
        headers: ["Código asignado", "Identificador de referencia", "Valor original"],
        widths: [0.22, 0.4, 0.38],
        rows: audit.identityGroups.map((g) => {
          const ref = audit.mapping.find((e) => e.detectionId === g.referenceId)!;
          const kind = g.referenceKind ?? "nhc";
          return [
            g.code,
            isReferenceKind(kind) ? REFERENCE_LABELS[kind] : dataLabel(ref),
            literal(ref.original),
          ];
        }),
      }
    );
  }
  blocks.push(
    { kind: "heading", text: "Detalle de las transformaciones" },
    {
      kind: "table",
      headers: ["N.º / tipo de dato", "Original", "Tratamiento aplicado"],
      widths: [0.25, 0.35, 0.4],
      rows: audit.mapping.map((e, i) => [
        String(i + 1) + ". " + dataLabel(e),
        literal(e.original),
        treatment(audit, e, literal),
      ]),
    },
    { kind: "heading", text: "Anexo técnico de trazabilidad" },
    {
      kind: "paragraph",
      text:
        "Sesión: " +
        audit.sessionId +
        ". Aceptados: " +
        t.accepted +
        ". Modificados: " +
        t.modified +
        ".",
    },
    {
      kind: "paragraph",
      text: "Los números de fila remiten al detalle anterior. Las posiciones se expresan sobre el texto original. XXX y las sustituciones muchos-a-uno no permiten una reversión automática inequívoca.",
    },
    {
      kind: "table",
      headers: ["N.º / posición", "Identificador interno / estado", "Propuesta y nota"],
      widths: [0.18, 0.44, 0.38],
      rows: audit.mapping.map((e, i) => [
        String(i + 1) + ". " + e.start + "-" + e.end,
        literal(e.detectionId) +
          " | " +
          e.type +
          (e.subtype ? "/" + e.subtype : "") +
          " | " +
          statusLabels[e.status],
        (e.proposed === undefined
          ? "Sin propuesta"
          : e.proposed === ""
            ? "Propuesta: eliminar"
            : "Propuesta: " + literal(e.proposed)) + (e.note ? " | Nota: " + literal(e.note) : ""),
      ]),
    }
  );
  return blocks;
}
// Escape raw cells once, including backslashes before literal delimiters.
function textCell(value: string): string {
  return value.replace(/[\\|\r\n\t]/g, (char) => {
    if (char === "\r") return "\\r";
    if (char === "\n") return "\\n";
    if (char === "\t") return "\\t";
    return "\\" + char;
  });
}

export function serializeHumanConfidentialAudit(
  audit: ConfidentialAudit,
  policy?: PrivacyPolicyId
): string {
  return (
    CONFIDENTIAL_AUDIT_WARNING_LINE +
    "\n" +
    reportBlocks(audit, policy, (value) => value)
      .flatMap((b) =>
        b.kind === "table"
          ? [b.headers.join(" | "), ...b.rows.map((r) => r.map(textCell).join(" | ")), ""]
          : [b.text, ""]
      )
      .join("\n") +
    "\n"
  );
}
// DOCX paragraphs and real table cells. Refuse unrepresentable source values
// rather than silently narrowing them.
function xml(s: string): string {
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/u.test(s))
    throw Error("Caracteres no representables en Word");
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function wp(text: string, size = 20, bold = false, color = "403A36") {
  return (
    '<w:p><w:pPr><w:spacing w:after="90"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:color w:val="' +
    color +
    '"/><w:sz w:val="' +
    size +
    '"/>' +
    (bold ? "<w:b/>" : "") +
    '</w:rPr><w:t xml:space="preserve">' +
    xml(text) +
    "</w:t></w:r></w:p>"
  );
}
function wt(b: Extract<Block, { kind: "table" }>) {
  const widths = b.widths.map((x) => Math.round(x * 9350));
  const row = (cells: readonly string[], header: boolean) =>
    "<w:tr>" +
    (header ? "<w:trPr><w:tblHeader/></w:trPr>" : "") +
    cells
      .map(
        (cell, i) =>
          '<w:tc><w:tcPr><w:tcW w:w="' +
          widths[i] +
          '" w:type="dxa"/>' +
          (header ? '<w:shd w:fill="F1E9E6"/>' : "") +
          "</w:tcPr>" +
          wp(cell, 18, header, header ? "835852" : "403A36") +
          "</w:tc>"
      )
      .join("") +
    "</w:tr>";
  return (
    '<w:tbl><w:tblPr><w:tblW w:w="9350" w:type="dxa"/><w:tblBorders>' +
    ["top", "left", "bottom", "right", "insideH", "insideV"]
      .map((k) => "<w:" + k + ' w:val="single" w:sz="4" w:color="DED6D0"/>')
      .join("") +
    '</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>' +
    widths.map((w) => '<w:gridCol w:w="' + w + '"/>').join("") +
    "</w:tblGrid>" +
    row(b.headers, true) +
    b.rows.map((r) => row(r, false)).join("") +
    "</w:tbl>"
  );
}
export async function buildConfidentialDocxBytes(
  audit: ConfidentialAudit,
  policy?: PrivacyPolicyId
): Promise<Uint8Array> {
  const body = buildConfidentialReport(audit, policy)
    .map((b) =>
      b.kind === "table"
        ? wt(b)
        : wp(
            b.text,
            b.kind === "title" ? 42 : b.kind === "heading" ? 28 : 20,
            b.kind !== "paragraph",
            b.kind === "notice"
              ? "855040"
              : b.kind === "title" || b.kind === "heading"
                ? "835852"
                : "403A36"
          )
    )
    .join("");
  return packWordprocessingDocument(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1278" w:bottom="1080" w:left="1278"/></w:sectPr></w:body></w:document>'
  );
}
// PDF uses the existing governed WinAnsi representation boundary. No
// fallback, truncation or remote resources. Wrap by code point to keep
// every value within its cell; long rows continue over pages.
export async function buildConfidentialPdfBytes(
  audit: ConfidentialAudit,
  policy?: PrivacyPolicyId
): Promise<Uint8Array> {
  const blocks = buildConfidentialReport(audit, policy);
  const text = blocks
    .flatMap((b) => (b.kind === "table" ? [...b.headers, ...b.rows.flat()] : [b.text]))
    .join("\n");
  const refusal = findPdfRepresentationError(text);
  if (refusal) throw refusal;
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica),
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28,
    H = 841.89,
    M = 44,
    CW = W - 2 * M,
    ink = rgb(0.25, 0.23, 0.21),
    wine = rgb(0.51, 0.35, 0.32),
    line = rgb(0.87, 0.84, 0.81);
  let page: PDFPage,
    y = 0,
    pageNumber = 0;
  function newPage() {
    page = doc.addPage([W, H]);
    pageNumber++;
    page.drawText("CONFIDENCIAL - Uso interno autorizado", {
      x: M,
      y: H - 28,
      size: 9,
      font: bold,
      color: wine,
    });
    page.drawText("Página " + pageNumber, {
      x: W - M - 55,
      y: 23,
      size: 9,
      font: regular,
      color: ink,
    });
    y = H - 56;
  }
  function ensure(height: number) {
    if (y - height < M) newPage();
  }
  function wrap(value: string, font: PDFFont, size: number, width: number) {
    const chunks: string[] = [];
    let current = "";
    for (const char of value) {
      if (current && font.widthOfTextAtSize(current + char, size) > width) {
        chunks.push(current);
        current = char;
      } else current += char;
    }
    chunks.push(current);
    return chunks;
  }
  function paragraph(value: string, size: number, font: PDFFont, color = ink) {
    for (const text of wrap(value, font, size, CW)) {
      ensure(size + 5);
      if (text) page.drawText(text, { x: M, y: y - size, size, font, color });
      y -= size + 5;
    }
    y -= 5;
  }
  function table(b: Extract<Block, { kind: "table" }>) {
    const widths = b.widths.map((v) => v * CW);
    const header = () => {
      const height = 28;
      ensure(height);
      let x = M;
      for (let i = 0; i < widths.length; i++) {
        page.drawRectangle({
          x,
          y: y - height,
          width: widths[i],
          height,
          color: rgb(0.95, 0.92, 0.9),
          borderColor: line,
          borderWidth: 0.5,
        });
        wrap(b.headers[i], bold, 9, widths[i] - 12).forEach((v, j) =>
          page.drawText(v, { x: x + 6, y: y - 12 - j * 10, size: 9, font: bold, color: wine })
        );
        x += widths[i];
      }
      y -= height;
    };
    header();
    for (const row of b.rows) {
      const cells = row.map((v, i) => wrap(v, regular, 9, widths[i] - 12));
      const max = Math.max(...cells.map((c) => c.length));
      let index = 0;
      while (index < max) {
        if (y - 25 < M) {
          newPage();
          header();
        }
        const n = Math.min(max - index, Math.max(1, Math.floor((y - M - 10) / 12)));
        const height = n * 12 + 10;
        let x = M;
        for (let i = 0; i < widths.length; i++) {
          page.drawRectangle({
            x,
            y: y - height,
            width: widths[i],
            height,
            borderColor: line,
            borderWidth: 0.5,
          });
          cells[i].slice(index, index + n).forEach((v, j) => {
            if (v)
              page.drawText(v, {
                x: x + 6,
                y: y - 14 - j * 12,
                size: 9,
                font: regular,
                color: ink,
              });
          });
          x += widths[i];
        }
        y -= height;
        index += n;
      }
    }
    y -= 12;
  }
  newPage();
  for (const b of blocks) {
    if (b.kind === "table") {
      table(b);
      continue;
    }
    if (b.kind === "heading") {
      ensure(70);
      paragraph(b.text, 14, bold, wine);
    } else if (b.kind === "title") paragraph(b.text, 24, bold, wine);
    else if (b.kind === "notice") paragraph(b.text, 11, bold, wine);
    else paragraph(b.text, 10, regular);
  }
  return doc.save();
}
