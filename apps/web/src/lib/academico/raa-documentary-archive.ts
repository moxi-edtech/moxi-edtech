import { createHash } from "node:crypto";
import { z } from "zod";

const uuid = z.string().uuid();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const MAX_BYTES = 5 * 1024 * 1024;
export const documentaryArchiveContext = z.object({
  escolaId: uuid, alunoId: uuid, candidaturaId: uuid, historicoId: uuid, disciplinaId: uuid,
  matriculaId: uuid, expectedSha256: hash,
}).strict();
export type DocumentaryArchiveContext = z.infer<typeof documentaryArchiveContext>;
export type ArchiveObject = { id: string; version: string; name: string };
export type DocumentaryArchiveIO = {
  // These adapters must be bound to a previously authenticated and authorized
  // school context. The source is selected from the persisted candidate.
  readSource: () => Promise<Blob>;
  uploadOnce: (path: string, bytes: Uint8Array, contentType: string) => Promise<void>;
  readArchive: (path: string) => Promise<Blob>;
  getArchiveObject: (path: string) => Promise<ArchiveObject>;
};
export function documentarySourcePath(escolaId: string, candidaturaId: string, dados: unknown): string {
  uuid.parse(escolaId); uuid.parse(candidaturaId);
  const parsed = z.object({ documentos: z.object({ notas: z.string().max(512) }) }).safeParse(dados);
  if (!parsed.success) throw new Error("RAA_DOCUMENT_NOT_FOUND");
  const path = parsed.data.documentos.notas;
  const prefix = escolaId + "/" + candidaturaId + "/";
  const name = path.slice(prefix.length);
  if (!path.startsWith(prefix) || !/^[a-zA-Z0-9_-]+\.(pdf|jpg|jpeg|png|webp)$/i.test(name)) {
    throw new Error("RAA_DOCUMENT_SOURCE_INVALID");
  }
  return path;
}
export function documentaryMime(bytes: Uint8Array): string {
  const b = Buffer.from(bytes);
  if (b.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (b.length >= 3 && b[0] === 255 && b[1] === 216 && b[2] === 255) return "image/jpeg";
  if (b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  throw new Error("RAA_DOCUMENT_FORMAT_INVALID");
}
export async function readDocumentaryBytes(blob: Blob) {
  if (blob.size === 0 || blob.size > MAX_BYTES) throw new Error("RAA_DOCUMENT_SIZE_INVALID");
  return new Uint8Array(await blob.arrayBuffer());
}
export function documentarySha256(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}
/** Preserve the exact bytes that were reviewed. Never overwrite an archive,
 * and never treat a duplicate response as proof that the existing bytes match.
 * The hash is an optimistic review token, not proof of academic authenticity. */
export async function archiveReviewedDocument(context: DocumentaryArchiveContext, io: DocumentaryArchiveIO) {
  const c = documentaryArchiveContext.parse(context);
  return archiveVerifiedBytes(c.expectedSha256, sha => [c.escolaId, "raa-evidence", "v1", c.alunoId, c.historicoId, c.disciplinaId, sha].join("/"), io);
}
const papArchiveContext = z.object({
  escolaId: uuid, matriculaId: uuid, sessaoId: uuid, expectedSha256: hash,
}).strict();
/** Trusted server adapters only. Reuse the exact-byte archive contract for
 * an act of the jury; neither this hash nor a PDF header verifies a signature. */
export async function archiveReviewedPapAct(context: z.input<typeof papArchiveContext>, io: DocumentaryArchiveIO) {
  const c = papArchiveContext.parse(context);
  return archiveVerifiedBytes(c.expectedSha256, sha => [c.escolaId, "raa-professional", "v1", c.matriculaId, c.sessaoId, "acta", sha].join("/"), io, "application/pdf");
}
async function archiveVerifiedBytes(expectedSha256: string, pathFor: (sha: string) => string, io: DocumentaryArchiveIO, requiredMime?: string) {
  const bytes = await readDocumentaryBytes(await io.readSource());
  const contentType = documentaryMime(bytes);
  if (requiredMime && contentType !== requiredMime) throw new Error("RAA_DOCUMENT_FORMAT_INVALID");
  const sha256 = documentarySha256(bytes);
  if (sha256 !== expectedSha256) throw new Error("RAA_DOCUMENT_CHANGED_REVIEW_REQUIRED");
  const path = pathFor(sha256);
  // A failed upload may be an idempotent conflict or a lost response. The
  // immutable archive must independently pass read-back verification either way.
  try { await io.uploadOnce(path, bytes, contentType); } catch { /* verify below */ }
  const before = await io.getArchiveObject(path);
  const stored = await readDocumentaryBytes(await io.readArchive(path));
  const after = await io.getArchiveObject(path);
  if (!uuid.safeParse(before.id).success || !before.version || before.name !== path ||
      after.id !== before.id || after.version !== before.version || after.name !== path ||
      documentarySha256(stored) !== sha256 || documentaryMime(stored) !== contentType) {
    throw new Error("RAA_DOCUMENT_ARCHIVE_MISMATCH");
  }
  return { objectId: before.id, version: before.version, sha256 };
}
