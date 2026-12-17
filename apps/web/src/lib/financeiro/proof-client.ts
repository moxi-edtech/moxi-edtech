import { proofExtension } from "./manual-proof";
import { MAX_PROOF_IMAGE_BYTES, PROOF_IMAGE_TARGET_BYTES, scaledProofDimensions, proofFileError, proofImageDimensions } from "./proof-policy";

async function decodeImage(file: File): Promise<{source: CanvasImageSource; width: number; height: number; release: () => void}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close()};
    } catch { /* Safari/older devices: use the HTML image decoder. */ }
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Não foi possível abrir a imagem."));
      image.src = url;
    });
    return {source: image, width: image.naturalWidth, height: image.naturalHeight, release: () => { image.src = ""; URL.revokeObjectURL(url); }};
  } catch (error) { URL.revokeObjectURL(url); throw error; }
}

export async function prepareProofFile(file: File): Promise<File> {
  const error = proofFileError(file);
  if (error) throw new Error(error);
  const header = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  if (!proofExtension(file.type, header)) throw new Error("Formato de comprovativo inválido.");
  if (file.type === "application/pdf") return file; // preserve signatures and original PDF bytes
  const dimensions = proofImageDimensions(file.type, header);
  scaledProofDimensions(dimensions.width, dimensions.height);
  const decoded = await decodeImage(file);
  const canvas = document.createElement("canvas");
  try {
    const {width, height} = scaledProofDimensions(decoded.width, decoded.height);
    if (file.size <= PROOF_IMAGE_TARGET_BYTES && width === decoded.width && height === decoded.height) return file;
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d", {alpha: false});
    if (!ctx) throw new Error("Não foi possível optimizar a imagem.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0,0,width,height);
    ctx.drawImage(decoded.source,0,0,width,height);
    let best: Blob | null = null;
    for (const quality of [0.8, 0.72, 0.65]) {
      let blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,"image/webp",quality));
      if (blob?.type !== "image/webp") blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve,"image/jpeg",quality));
      if (blob && (blob.type === "image/webp" || blob.type === "image/jpeg") && (!best || blob.size < best.size)) best = blob;
      if (best && best.size <= PROOF_IMAGE_TARGET_BYTES) break;
    }
    if (width === decoded.width && height === decoded.height && file.size <= MAX_PROOF_IMAGE_BYTES && (!best || file.size <= best.size)) return file;
    if (!best || best.size > MAX_PROOF_IMAGE_BYTES) throw new Error("A imagem não pôde ser reduzida para 1 MB. Envia uma captura mais nítida ou um PDF.");
    return new File([best], "comprovativo." + (best.type === "image/webp" ? "webp" : "jpg"), {type: best.type});
  } finally {
    decoded.release();
    canvas.width = 0; canvas.height = 0;
  }
}

export async function proofFingerprint(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,"0")).join("");
}

export function uploadProof(url: string, formData: FormData, onProgress: (pct: number) => void) {
  return new Promise<{ok?: boolean; error?: string}>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.timeout = 120_000;
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100)); };
    xhr.onload = () => {
      try {
        const json = JSON.parse(xhr.responseText || "{}");
        if (xhr.status >= 200 && xhr.status < 300 && json.ok) resolve(json);
        else reject(new Error(json?.error ?? "Falha ao enviar comprovativo."));
      } catch { reject(new Error("Resposta inválida do servidor. Tenta novamente.")); }
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new Error("Falha de ligação. Tenta novamente."));
    xhr.send(formData);
  });
}
