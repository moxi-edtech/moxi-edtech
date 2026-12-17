import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseServerRole } from "@/lib/supabaseServerRole";
import {
  archiveReviewedDocument, documentaryMime, documentarySha256,
  documentarySourcePath, readDocumentaryBytes,
} from "@/lib/academico/raa-documentary-archive";
import { isDocumentaryBalcaoRole, type DocumentaryBalcaoOperation } from "./raa-documentary-operation";
import { z } from "zod";

const sourceSchema = z.object({ source_path: z.string(), aluno_id: z.string().uuid() });
const objectSchema = z.object({ id: z.string().uuid(), version: z.string().min(1), name: z.string() });
type Input = { db: SupabaseClient<any>; escolaId: string; alunoId: string; role: unknown;
  body: DocumentaryBalcaoOperation; key: string };
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

/** Existing Balcao authentication, school-wide scope and exact role are checked
 * before any privileged archive access. SQL rechecks the same context.
 * The RPC activation gates intentionally keep this path unavailable in prod. */
export async function handleDocumentaryBalcao({ db, escolaId, alunoId, role, body, key }: Input) {
  if (!isDocumentaryBalcaoRole(role)) return json({ ok: false, code: "RAA_DOCUMENTARY_FORBIDDEN" }, 403);
  const call = async (action: string, payload: Record<string, unknown>) => {
    const { data, error } = await db.rpc("raa_documentary_balcao_v1", {
      p_escola_id: escolaId, p_matricula_id: body.matricula_id, p_acao: action,
      p_payload: payload, p_chave: key,
    });
    if (error) {
      const code = error.message?.match(/\b(?:RAA_(?:DOCUMENTARY|EVIDENCE)_[A-Z_]+|IDEMPOTENCY_CONFLICT)\b/)?.[0]
        ?? (error.code === "PGRST202" || error.code === "42883" ? "RAA_DOCUMENTARY_NOT_ENABLED" : "RAA_DOCUMENTARY_OPERATION_FAILED");
      throw Object.assign(new Error(code), { code, status: error.code === "42501" ? 403 : 409 });
    }
    return data;
  };
  const { acao, matricula_id: _matriculaId, ...payload } = body;
  try {
    if (acao !== "conferir_documento_dependencia" && acao !== "ratificar_dependencia_documental") {
      return json(await call(acao, payload));
    }
    const source = sourceSchema.parse(await call("conferir_documento_dependencia", payload));
    // Do not trust a caller-provided storage path. The RPC derives it from the
    // exact persisted admission, student and enrollment, after authorization.
    if (source.aluno_id !== alunoId) throw new Error("RAA_DOCUMENT_SOURCE_INVALID");
    const sourcePath = documentarySourcePath(escolaId, body.candidatura_id, { documentos: { notas: source.source_path } });
    const readSource = async () => {
      const { data, error } = await db.storage.from("candidaturas").download(sourcePath);
      if (error || !data) throw new Error("RAA_DOCUMENT_NOT_FOUND");
      return data;
    };
    if (acao === "conferir_documento_dependencia") {
      const bytes = await readDocumentaryBytes(await readSource());
      const contentType = documentaryMime(bytes);
      // The exact bytes returned for review produce the optimistic review token.
      return new Response(Buffer.from(bytes), { headers: {
        "Content-Type": contentType, "X-Document-Sha256": documentarySha256(bytes),
        "Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      } });
    }
    const admin = supabaseServerRole<any>();
    const archive = admin.storage.from("archive-retention");
    const evidence = await archiveReviewedDocument({
      escolaId, alunoId, candidaturaId: body.candidatura_id, historicoId: body.historico_id,
      disciplinaId: body.disciplina_id, matriculaId: body.matricula_id,
      expectedSha256: body.expected_sha256,
    }, {
      readSource,
      uploadOnce: async (path, bytes, contentType) => {
        const { error } = await archive.upload(path, Buffer.from(bytes), {
          contentType, upsert: false,
          metadata: { raa_source_candidatura_id: body.candidatura_id,
            raa_source_path: sourcePath, raa_sha256: body.expected_sha256 },
        });
        if (error) throw error;
      },
      readArchive: async path => {
        const { data, error } = await archive.download(path);
        if (error || !data) throw new Error("RAA_DOCUMENT_ARCHIVE_MISMATCH");
        return data;
      },
      getArchiveObject: async path => {
        const object = objectSchema.parse(await call("arquivo_dependencia_metadata", payload));
        if (object.name !== path) throw new Error("RAA_DOCUMENT_ARCHIVE_MISMATCH");
        return object;
      },
    });
    // SQL rechecks current source pointer and protected object identity/version.
    return json(await call("ratificar_dependencia_documental", {
      ...payload, object_id: evidence.objectId, version: evidence.version,
    }));
  } catch (error) {
    const e = error as { code?: string; message?: string; status?: number };
    const code = e.code ?? (/^RAA_DOCUMENT_[A-Z_]+$/.test(e.message ?? "") ? e.message : "RAA_DOCUMENTARY_OPERATION_FAILED");
    return json({ ok: false, code, error: code === "RAA_DOCUMENTARY_NOT_ENABLED"
      ? "A regularização documental de dependências ainda não está disponível."
      : "Não foi possível confirmar a operação documental. Confira a evidência e actualize o atendimento." }, e.status ?? 409);
  }
}
