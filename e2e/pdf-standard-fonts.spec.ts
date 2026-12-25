import { PDFDocument, StandardFonts } from "pdf-lib";
import { test, expect } from "./harness/fixtures";
import { selectFiles } from "./harness/flows";
import { extractPdfText, readableText } from "./harness/pdf-readback";

for (const ambiguous of [false, true])
  test(
    ambiguous
      ? "PDF refuses a Dingbats check mark misread as a digit"
      : "standard PDF fonts preserve accents, clinical symbols and an identifier without font requests",
    async ({ page }) => {
      const doc = await PDFDocument.create();
      const sheet = doc.addPage();
      const lines = [
        [StandardFonts.Helvetica, "DNI 12345670A. Diagnóstico: asma."],
        [StandardFonts.TimesRoman, "Revisión: mañana."],
        [StandardFonts.Courier, "Control 25 mg"],
        [StandardFonts.Symbol, "αβγ"],
      ] as const;
      for (let i = 0; i < lines.length; i++) {
        const [name, text] = lines[i];
        sheet.drawText(text, { x: 40, y: 680 - i * 44, size: 15, font: await doc.embedFont(name) });
      }
      if (ambiguous)
        sheet.drawText("✓", {
          x: 40,
          y: 420,
          size: 15,
          font: await doc.embedFont(StandardFonts.ZapfDingbats),
        });
      const bytes = await doc.save();
      const warnings: string[] = [];
      const fonts: string[] = [];
      page.on("console", (msg) => {
        if (/standardFontDataUrl|Unable to load font data|fetchStandardFontData/i.test(msg.text()))
          warnings.push(msg.text());
      });
      page.on("request", (req) => {
        if (/standard_fonts|\.pfb\b|\.ttf\b/i.test(req.url())) fonts.push(req.url());
      });
      await page.goto("/");
      const file = {
        name: "synthetic.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from(bytes),
      };
      await selectFiles(page, file);
      await page.getByRole("button", { name: "Crear trabajo" }).click();
      if (ambiguous) {
        await expect(page.getByRole("alert").first()).toContainText(/página 1.*símbolos/, {
          timeout: 30000,
        });
        await expect(page.getByRole("region", { name: "Contexto del trabajo" })).toContainText(
          "Aún no hay trabajo"
        );
        await page.reload();
        await selectFiles(page, [
          file,
          { name: "control.txt", mimeType: "text/plain", buffer: Buffer.from("Control 3") },
        ]);
        await page.getByRole("button", { name: "Crear trabajo" }).click();
        const row = page
          .getByRole("list", { name: "Estado de los documentos del lote" })
          .getByRole("listitem")
          .filter({ hasText: file.name });
        await expect(row).toContainText(/Error.*página 1.*símbolos/, { timeout: 30000 });
      } else {
        const text = page.getByRole("group", { name: "Texto del documento con hallazgos" });
        await expect(text).toBeVisible({ timeout: 30000 });
        const readback = readableText(await extractPdfText(bytes));
        for (const [, value] of lines) {
          expect(readback).toContain(value);
          await expect(text).toContainText(value);
        }
        await expect(
          page.getByRole("button", { name: "Revisar 12345670A", exact: true })
        ).toBeVisible();
      }
      expect(fonts).toEqual([]);
      expect(warnings).toEqual([]);
    }
  );
