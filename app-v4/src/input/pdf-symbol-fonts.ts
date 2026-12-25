// With useSystemFonts enabled, PDF.js 4.10.38 requests font bytes only for
// these two standard faces. Keep the lookup independent of document paths.
// Redistribution notice: public/LICENSE_FOXIT.txt.
import symbol from "pdfjs-dist/standard_fonts/FoxitSymbol.pfb?url&inline";
import dingbats from "pdfjs-dist/standard_fonts/FoxitDingbats.pfb?url&inline";

export class PdfSymbolFonts {
  readonly fetch = async ({ filename }: { filename: string }): Promise<Uint8Array> => {
    const source =
      filename === "FoxitSymbol.pfb"
        ? symbol
        : filename === "FoxitDingbats.pfb"
          ? dingbats
          : undefined;
    if (!source?.startsWith("data:") || !source.includes(";base64,")) {
      throw new Error("Unrecognized local PDF font");
    }
    // A worker can take ownership of the buffer. Return a fresh copy.
    return Uint8Array.from(atob(source.slice(source.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  };
}
