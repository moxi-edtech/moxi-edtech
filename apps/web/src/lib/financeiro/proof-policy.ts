export const PROOF_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export const MAX_PROOF_PDF_BYTES = 4 * 1024 * 1024;
export const MAX_PROOF_IMAGE_BYTES = 1024 * 1024;
export const MAX_PROOF_SOURCE_BYTES = 20 * 1024 * 1024;
export const PROOF_IMAGE_TARGET_BYTES = 350 * 1024;
export const PROOF_IMAGE_MAX_SIDE = 1600;
export const PROOF_MAX_PIXELS = 24_000_000;

export function proofSizeLimit(mime: string) {
  return mime === "application/pdf" ? MAX_PROOF_PDF_BYTES : MAX_PROOF_IMAGE_BYTES;
}

export function scaledProofDimensions(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > PROOF_MAX_PIXELS) {
    throw new Error("Imagem demasiado grande. Envia uma captura mais pequena ou um PDF.");
  }
  const ratio = Math.min(1, PROOF_IMAGE_MAX_SIDE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}

export function proofGroups<T extends { id: string }>(items: T[], assignments: Record<string, number>) {
  const map = new Map<number, T[]>();
  for (const item of items) {
    const group = assignments[item.id] ?? 0;
    map.set(group, [...(map.get(group) ?? []), item]);
  }
  return [...map.entries()].sort(([a], [b]) => a - b).map(([number, rows]) => ({
    number, rows, key: JSON.stringify(rows.map(row => row.id).sort()),
  }));
}

export function proofFileError(file: Pick<File, "type" | "size">) {
  if (!PROOF_TYPES.some(type => type === file.type)) return "Envia PDF, JPG, PNG ou WEBP.";
  if (!file.size) return "O comprovativo está vazio.";
  if (file.size > (file.type === "application/pdf" ? MAX_PROOF_PDF_BYTES : MAX_PROOF_SOURCE_BYTES)) {
    return file.type === "application/pdf" ? "O PDF ultrapassa 4 MB." : "A imagem ultrapassa 20 MB.";
  }
  return null;
}

// Read dimensions before decoding, so oversized/decompression-bomb images are
// rejected without allocating a full raster. JPEG metadata scan is bounded.
export function proofImageDimensions(mime: string, bytes: Uint8Array): {width: number; height: number} {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime === "image/png" && bytes.length >= 24) {
    return { width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (mime === "image/jpeg") {
    let i = 2;
    while (i + 4 <= bytes.length && bytes[i] === 255) {
      while (i < bytes.length && bytes[i] === 255) i++;
      const marker = bytes[i++];
      if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break;
      const length = v.getUint16(i);
      if (length < 2 || i + length > bytes.length) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && length >= 7) {
        return { width: v.getUint16(i + 5), height: v.getUint16(i + 3) };
      }
      i += length;
    }
  }
  if (mime === "image/webp" && bytes.length >= 30) {
    const chunk = String.fromCharCode(...bytes.subarray(12,16));
    if (chunk === "VP8X" && (bytes[20] & 2)) throw new Error("Envia uma imagem estática.");
    if (chunk === "VP8X") return {width: 1 + bytes[24] + 256 * bytes[25] + 65536 * bytes[26], height: 1 + bytes[27] + 256 * bytes[28] + 65536 * bytes[29]};
    if (chunk === "VP8L" && bytes[20] === 0x2f) {
      const bits = v.getUint32(21, true);
      return {width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff)};
    }
    if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
      return {width: v.getUint16(26,true) & 0x3fff, height: v.getUint16(28,true) & 0x3fff};
    }
  }
  throw new Error("Não foi possível ler a imagem. Envia outra imagem ou um PDF.");
}
