import { billingProofLocator } from "@/lib/financeiro/manual-proof";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { proofSizeLimit, proofImageDimensions, PROOF_IMAGE_MAX_SIDE } from "@/lib/financeiro/proof-policy";
import { proofExtension } from "@/lib/financeiro/manual-proof";
import { createRouteClient } from "@/lib/supabase/route-client";
import { getAlunoContext } from "@/lib/alunoContext";
import { resolveSelectedStudentId } from "@/lib/portalAlunoAuth";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { requireRecurringTuition } from "@/lib/school-profile/guards";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const COMPROVATIVOS_BUCKET = "billing-proofs";

export async function POST(request: Request) {
  try {
    const { supabase, ctx } = await getAlunoContext();
    if (!ctx?.escolaId || !ctx.userId) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    // Comprovativos são para mensalidades: só existem em escolas com propina recorrente.
    const financeGuard = requireRecurringTuition(
      await resolveSchoolOperatingProfile(supabase as any, ctx.escolaId),
    );
    if (!financeGuard.ok) {
      return NextResponse.json(financeGuard, { status: 409 });
    }

    const authorizedIds = ctx.alunoIds;

    const formData = await request.formData();
    const mensalidadeIds = Array.from(new Set([
      ...formData.getAll("mensalidadeIds").map((value) => value.toString()),
      ...(formData.get("mensalidadeId") ? [formData.get("mensalidadeId")!.toString()] : []),
    ].filter(Boolean)));
    const studentIdParam = formData.get("studentId")?.toString() ?? null;
    const mensagemRaw = formData.get("mensagem")?.toString() ?? null;
    const file = formData.get("file");
    if (!mensalidadeIds.length || mensalidadeIds.length > 24 || !(file instanceof File)) return NextResponse.json({ ok: false, error: "Seleccione entre 1 e 24 mensalidades" }, { status: 400 });

    const mensagem = mensagemRaw ? mensagemRaw.trim().slice(0, 500) : null;

    if (file.size === 0) return NextResponse.json({ ok: false, error: "Comprovativo vazio." }, { status: 400 });
    if (file.size > proofSizeLimit(file.type)) {
      return NextResponse.json({ ok: false, error: "O ficheiro excede o limite (1 MB por imagem ou 4 MB por PDF)." }, { status: 413 });
    }

    const alunoId = resolveSelectedStudentId({ selectedId: studentIdParam, authorizedIds, fallbackId: ctx.alunoId });
    if (!alunoId) return NextResponse.json({ ok: false, error: "Aluno não autorizado" }, { status: 403 });

    const routeClient = await createRouteClient();
    const { data: mensalidades } = await routeClient
      .from("mensalidades")
      .select("id, status")
      .in("id", mensalidadeIds)
      .eq("escola_id", ctx.escolaId)
      .eq("aluno_id", alunoId);
    if ((mensalidades ?? []).length !== mensalidadeIds.length) return NextResponse.json({ ok: false, error: "Uma ou mais mensalidades não foram encontradas" }, { status: 404 });

    if ((mensalidades ?? []).some((mensalidade) => mensalidade.status === "pago")) {
      return NextResponse.json({ ok: false, error: "A selecção contém uma mensalidade já paga" }, { status: 400 });
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const extension = proofExtension(file.type, bytes);
    if (!extension) return NextResponse.json({ ok: false, error: "Formato inválido. Envie PDF, JPG, PNG ou WEBP." }, { status: 415 });
    if (extension !== "pdf") {
      try {
        const { width, height } = proofImageDimensions(file.type, bytes);
        if (width < 1 || height < 1 || Math.max(width,height) > PROOF_IMAGE_MAX_SIDE) throw new Error("dimensões");
      } catch {
        return NextResponse.json({ ok: false, error: "A imagem precisa de ser optimizada. Selecciona novamente o ficheiro." }, { status: 415 });
      }
    }
    const proofSha256 = createHash("sha256").update(bytes).digest("hex");
    // Retry only the exact proof and group. A distinct transfer must not be
    // reported as accepted merely because another request reserved the months.
    const { data: pending, error: pendingError } = await routeClient.from("pagamentos")
      .select("mensalidade_id, meta").eq("escola_id",ctx.escolaId).eq("aluno_id",alunoId)
      .in("mensalidade_id",mensalidadeIds).eq("status","pending").not("evidence_url","is",null);
    if (pendingError) return NextResponse.json({ok:false,error:"Não foi possível consultar o estado do pagamento."},{status:503});
    if (pending?.length) {
      const target = [...mensalidadeIds].sort().join(",");
      const matches = pending.every(payment => {
        const meta = payment.meta as {proof_sha256?: string; lote_mensalidade_ids?: string[]} | null;
        return meta?.proof_sha256 === proofSha256 && Array.isArray(meta.lote_mensalidade_ids) && [...meta.lote_mensalidade_ids].sort().join(",") === target;
      });
      if (matches && new Set(pending.map(p => p.mensalidade_id)).size === mensalidadeIds.length)
        return NextResponse.json({ok:true,status:"pending",mensalidade_ids:mensalidadeIds,idempotent:true});
      return NextResponse.json({ok:false,error:"Já existe um comprovativo em validação. Actualiza a lista."},{status:409});
    }
    const objectPath = `${ctx.escolaId}/${alunoId}/consolidado/${crypto.randomUUID()}.${extension}`;

    const { error: uploadError } = await routeClient.storage
      .from(COMPROVATIVOS_BUCKET)
      .upload(objectPath, bytes, { contentType: file.type || "application/octet-stream", upsert: false });
    if (uploadError) return NextResponse.json({ ok: false, error: uploadError.message }, { status: 500 });

    const evidenceUrl = billingProofLocator(process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? "", objectPath);

    type RpcResponse = { ok?: boolean; error?: string; pagamento_id?: string; pagamento_ids?: string[]; lote_id?: string; idempotent?: boolean; status?: string };
    type SubmitComprovativoRpc = (
      fn: "aluno_submeter_comprovativo_pagamentos",
      args: {
        p_mensalidade_ids: string[];
        p_evidence_url: string;
        p_meta: Record<string, unknown>;
        p_mensagem: string | null;
      },
    ) => Promise<{ data: RpcResponse | null; error: { message: string } | null }>;

    const callSubmitComprovativo = routeClient.rpc.bind(routeClient) as unknown as SubmitComprovativoRpc;
    const { data: rpcData, error: rpcError } = await callSubmitComprovativo(
      "aluno_submeter_comprovativo_pagamentos",
      {
        p_mensalidade_ids: mensalidadeIds,
        p_evidence_url: evidenceUrl,
        p_mensagem: mensagem,
        p_meta: {
          storage_bucket: COMPROVATIVOS_BUCKET,
          storage_path: objectPath,
          proof_sha256: proofSha256,
          uploaded_via: "api/aluno/financeiro/comprovativo",
          aluno_id: alunoId,
        },
      },
    );

    if (rpcError || rpcData?.ok !== true) {
      if (!rpcError || rpcError.message?.startsWith("STATE:") || rpcError.message?.startsWith("DATA:") || rpcError.message?.startsWith("AUTH:")) await routeClient.storage.from(COMPROVATIVOS_BUCKET).remove([objectPath]);
      return NextResponse.json(
        { ok: false, error: rpcError?.message || rpcData?.error || "Falha ao registrar pagamento pendente" },
        { status: rpcError?.message?.startsWith("STATE:") ? 409 : 500 },
      );
    }

    return NextResponse.json({
      ok: true,
      status: "pending",
      pagamento_id: rpcData.pagamento_id ?? null,
      pagamento_ids: rpcData.pagamento_ids ?? [],
      lote_id: rpcData.lote_id ?? null,
      mensalidade_ids: mensalidadeIds,
      idempotent: rpcData.idempotent ?? false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro inesperado";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
