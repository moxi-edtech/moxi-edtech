import { NextResponse } from "next/server";
import { authorizePedagogicalOperation, authorizeTurmasManage } from "@/lib/escola/disciplinas";
import { z } from "zod";
import { readPedagogicalBackendContract } from "@/lib/institutional-access/backend-contract.server";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>();
    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes?.user;
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id);
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 });

    const operation = await authorizePedagogicalOperation(supabase, escolaId, user.id, "documents.academic.read", []);
    const authz = operation.pedagogical ? operation : await authorizeTurmasManage(supabase, escolaId, user.id);
    if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });

    const backend = await readPedagogicalBackendContract(supabase, escolaId, user.id);
    if (operation.pedagogical && (!backend.privacy || !backend.documentJobsYear)) {
      return NextResponse.json({ ok: false, error: "Leitura pedagógica de lotes ainda não homologada." }, { status: 409 });
    }
    const { id: jobId } = await ctx.params;
    const page = z.coerce.number().int().min(1).max(10000).safeParse(new URL(req.url).searchParams.get("page") ?? 1);
    if (!z.string().uuid().safeParse(jobId).success || !page.success) return NextResponse.json({ ok: false, error: "Pedido inválido" }, { status: 400 });
    const offset = (page.data - 1) * 50;
    if(operation.pedagogical){
      const {data,error}=await supabase.rpc("klasse_pedagogical_job_metadata_v1",{p_school:escolaId,p_job:jobId,p_offset:offset});
      if(error)return NextResponse.json({ok:false,error:"Não foi possível consultar o lote pedagógico."},{status:503});
      if(!data||data.job?.id!==jobId)return NextResponse.json({ok:false,error:"Lote não encontrado"},{status:404});
      const j=data.job;
      if(!Array.isArray(j.itens)||j.itens.length>50||data.page?.offset!==offset||data.page?.limit!==50
        ||![null,offset+50].includes(data.page?.nextOffset))return NextResponse.json({ok:false,error:"Contrato de lote inválido."},{status:503});
      return NextResponse.json({ok:true,job:{
        id:j.id,tipo:j.tipo,documento_tipo:j.documento_tipo,ano_letivo_id:j.ano_letivo_id,
        periodo_letivo_id:j.periodo_letivo_id,status:j.status,total_turmas:j.total_turmas,
        processed:j.processed,success_count:j.success_count,failed_count:j.failed_count,created_at:j.created_at,updated_at:j.updated_at,
        download_url:j.download_available===true?`/api/secretaria/documentos-oficiais/lote/${j.id}/download`:null,
        itens:j.itens.map((i:any)=>({id:i.id,turma_id:i.turma_id,status:i.status,retry_count:i.retry_count,updated_at:i.updated_at})),
      },page:{offset,limit:50,nextOffset:data.page.nextOffset}},{headers:{"Cache-Control":"private, no-store"}});
    }
    const jobQuery = backend.documentJobsYear
        ? supabase.from("pautas_lote_jobs").select("id,tipo,documento_tipo,periodo_letivo_id,status,total_turmas,processed,success_count,failed_count,zip_path,manifest_path,zip_checksum_sha256,signed_url_expires_at,error_message,created_at,updated_at,ano_letivo_id")
        : supabase.from("pautas_lote_jobs").select("id,tipo,documento_tipo,periodo_letivo_id,status,total_turmas,processed,success_count,failed_count,zip_path,manifest_path,zip_checksum_sha256,signed_url_expires_at,error_message,created_at,updated_at");
    const { data: job, error } = await jobQuery
      .eq("id", jobId)
      .eq("escola_id", escolaId)
      .single();

    if (error || !job) return NextResponse.json({ ok: false, error: error?.message || "Lote não encontrado" }, { status: 404 });

    const { data: itens, error: itemError } = await supabase
      .from("pautas_lote_itens")
      .select("id,turma_id,status,pdf_path,checksum_sha256,artifact_expires_at,error_message,retry_count,updated_at")
      .eq("job_id", jobId)
      .order("updated_at", { ascending: false }).order("id").range(offset, offset + 49);
    if (itemError) return NextResponse.json({ ok: false, error: "Não foi possível consultar os itens." }, { status: 400 });

    return NextResponse.json({ ok: true, job: { ...job, itens: itens ?? [] },
      page: { offset, limit: 50, nextOffset: itens?.length === 50 ? offset + 50 : null } },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
