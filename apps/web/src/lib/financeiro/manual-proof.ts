export function proofExtension(mime: string, bytes: Uint8Array): string | null {
  const matches = (offset: number, values: number[]) => values.every((value, index) => bytes[offset+index] === value);
  if (mime === "application/pdf" && matches(0,[37,80,68,70,45])) return "pdf";
  if (mime === "image/jpeg" && matches(0,[255,216,255])) return "jpg";
  if (mime === "image/png" && matches(0,[137,80,78,71,13,10,26,10])) return "png";
  if (mime === "image/webp" && matches(0,[82,73,70,70]) && matches(8,[87,69,66,80])) return "webp";
  return null;
}
export function storedProofPath(raw: string, base: string, school: string, student: string): string | null {
  try {
    const url = new URL(raw), origin = new URL(base).origin;
    const prefix = "/storage/v1/object/sign/billing-proofs/";
    if (url.origin !== origin || !url.pathname.startsWith(prefix)) return null;
    const path = decodeURIComponent(url.pathname.slice(prefix.length));
    if (!path.startsWith(school+"/"+student+"/") || path.split("/").some(p=>p===".."||p==="."||!p)||path.includes("\\")) return null;
    return path;
  } catch { return null; }
}
