import { z } from "zod";

const galleryFile = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
export const websiteContentSchema = z.object({
  about: z.string().trim().max(4000),
  mission: z.string().trim().max(1000),
  values: z.string().trim().max(1000),
  gallery: z.array(z.object({ file: z.string().regex(galleryFile), caption: z.string().trim().max(160) }).strict()).max(12),
  news: z.array(z.object({ title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(2000) }).strict()).max(8),
}).strict().superRefine((value, ctx) => {
  if (new Set(value.gallery.map(x => x.file)).size !== value.gallery.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["gallery"], message: "Fotografias repetidas." });
  }
});
export type WebsiteContent = z.infer<typeof websiteContentSchema>;
export const emptyWebsiteContent = (): WebsiteContent => ({ about: "", mission: "", values: "", gallery: [], news: [] });

// Even direct database writes cannot cause external URL fetching or expose
// another tenant's storage path. Render only this bounded public contract.
export function readWebsiteContent(raw: unknown): WebsiteContent {
  const parsed = websiteContentSchema.safeParse(raw);
  return parsed.success ? parsed.data : emptyWebsiteContent();
}
export function websiteGalleryPath(escolaId: string, file: string): string | null {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(escolaId) || !galleryFile.test(file)) return null;
  return "escolas/" + escolaId.toLowerCase() + "/website/" + file;
}

export function imageExtension(type: string, bytes: Uint8Array): "png" | "jpg" | "webp" | null {
  if (type === "image/png" && bytes.length > 8 && [137,80,78,71,13,10,26,10].every((v,i) => bytes[i] === v)) return "png";
  if (type === "image/jpeg" && bytes.length > 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpg";
  if (type === "image/webp" && bytes.length > 12 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP") return "webp";
  return null;
}
