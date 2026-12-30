import { createHash } from "node:crypto";
import { z } from "zod";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROOF = /^[0-9a-f]{64}$/;
const DOMAIN = "klasse:pauta-verificacao:v1:";
let originWarningEmitted = false;
export type PautaVerificationKind = "oficial" | "parcial";
export type PautaVerification = Readonly<{ url: string; kind: PautaVerificationKind }>;

export function parsePautaVerification(publicId: string, proof: string | null | undefined): { id: string; proof: string; kind: PautaVerificationKind } | null {
  const [prefix, ...pieces] = publicId.split("-");
  const id = pieces.join("-");
  if (!UUID.test(id) || !proof || !PROOF.test(proof)) return null;
  const kind = prefix === "o" ? "oficial" : prefix === "p" ? "parcial" : null;
  return kind ? { id, proof, kind } : null;
}

/** Only an existing reservation can supply these values. The public proof is
 * domain separated from the private write/reservation token, and never exposes it.
 * Partial batches use the exact item id; definitive editions the canonical id. */
export function buildPautaVerification(input: {
  publicationId: string; token: string; pdfPath: string; partial: boolean;
  baseUrl?: string;
}): PautaVerification | null {
  const { publicationId, token, pdfPath, partial } = input;
  const parts = pdfPath.split("/");
  if (!UUID.test(publicationId) || !UUID.test(token) || parts.length !== 6 ||
      !parts.slice(0, 3).every(part => UUID.test(part)) || parts[3] !== "balcao" ||
      !UUID.test(parts[4]) || parts[5] !== token + ".pdf")
    throw new Error("DOCUMENT_BATCH_VERIFICATION_RESERVATION_INVALID");
  // Trusted deploy configuration only; never derive a QR from request headers
  // or a school's free-form URL. Missing config preserves existing exports.
  const candidates = input.baseUrl === undefined
    ? [process.env.NEXT_PUBLIC_VALIDATION_BASE_URL, process.env.NEXT_PUBLIC_APP_URL]
    : [input.baseUrl];
  let base: URL | null = null;
  for (const configured of candidates) {
    if (!configured) continue;
    try {
      const url = new URL(configured);
      // Some existing documents configure the base as /documentos. A pauta
      // route is rooted at the deployment origin either way.
      if (url.protocol === "https:" && !url.username && !url.password &&
          ["/", "/documentos", "/documentos/"].includes(url.pathname) && !url.search && !url.hash) {
        base = new URL(url.origin);
        break;
      }
    } catch { /* try the configured app origin */ }
  }
  if (!base) {
    if (!originWarningEmitted) {
      originWarningEmitted = true;
      console.warn("[pauta] QR de validação omitido: origem HTTPS não configurada.");
    }
    return null;
  }
  const kind = partial ? "parcial" : "oficial";
  const id = partial ? parts[4] : publicationId;
  const proof = createHash("sha256").update(DOMAIN + kind + ":" + id + ":" + token).digest("hex");
  const url = new URL("/documentos/pauta/" + (partial ? "p-" : "o-") + id, base);
  url.searchParams.set("v", proof);
  return { url: url.toString(), kind };
}

/** Persist the checksum of the actual, final bytes (including the QR) on the
 * immutable object upload. No extra read/write request or recursive hash. */
export function pautaVerificationMetadata(link: PautaVerification | null, bytes: Uint8Array) {
  return link ? { metadata: {
    klasse_pauta_verificacao: "v1",
    klasse_pauta_sha256: createHash("sha256").update(bytes).digest("hex"),
    klasse_pauta_kind: link.kind,
  } } : {};
}

const PublicSummary = z.object({
  tipo: z.enum(["trimestral", "anual"]),
  estado: z.enum(["oficial", "parcial"]),
  escola: z.string().min(1),
  turma: z.string().min(1),
  ano: z.string().min(1),
  trimestre: z.number().int().nullable(),
  emitido_em: z.string().datetime({ offset: true }),
  checksum_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  publicado_para_alunos: z.boolean(),
}).strict().refine(value => value.tipo === "anual"
  ? value.trimestre === null && value.estado === "oficial" && !value.publicado_para_alunos
  : typeof value.trimestre === "number" && value.trimestre >= 1 && value.trimestre <= 3 &&
    (value.estado === "parcial" || value.publicado_para_alunos));
export type PublicPautaSummary = z.infer<typeof PublicSummary>;

export function parsePublicPautaSummary(data: unknown, kind: PautaVerificationKind): PublicPautaSummary | null {
  const result = PublicSummary.safeParse(data);
  return result.success && result.data.estado === kind ? result.data : null;
}
