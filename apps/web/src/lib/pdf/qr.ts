import { rgb, type PDFPage } from "pdf-lib";
import qrCode from "qr.js";

type SignatureLineOptions = {
  signerName?: string | null;
  signerRole?: string | null;
};

/** Render a vector QR locally. Four-module quiet zone; no network or raster decoder. */
export function drawValidationQr(page: PDFPage, url: string, x: number, y: number, size: number) {
  const matrix = qrCode(url).modules;
  const count = matrix.length;
  const quiet = 4;
  const unit = size / (count + 2 * quiet);
  const white = rgb(1, 1, 1), black = rgb(0, 0, 0);
  page.drawRectangle({ x, y, width: size, height: size, color: white });
  for (let row = 0; row < count; row++) {
    // Draw contiguous runs to reduce PDF operators.
    for (let col = 0; col < count;) {
      if (!matrix[row][col]) { col++; continue; }
      const start = col++;
      while (col < count && matrix[row][col]) col++;
      page.drawRectangle({
        x: x + (quiet + start) * unit,
        y: y + (quiet + count - row - 1) * unit,
        width: (col - start) * unit, height: unit, color: black,
      });
    }
  }
}

export function buildSignatureLine({ signerName, signerRole }: SignatureLineOptions) {
  if (!signerName && !signerRole) return "Emitido digitalmente";
  if (signerName && signerRole) return `Emitido por ${signerName} (${signerRole})`;
  if (signerName) return `Emitido por ${signerName}`;
  return signerRole ?? "Emitido digitalmente";
}
