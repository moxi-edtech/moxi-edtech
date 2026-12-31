// @kf2 allow-scan
import { NextResponse } from "next/server"
import { z } from "zod"
import { createHash } from "node:crypto"
import { supabaseServerRole } from "@/lib/supabaseServerRole"
import { supabaseServerTyped } from "@/lib/supabaseServer"
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser"
import { authorizePedagogicalOperation, authorizeTurmasManage } from "@/lib/escola/disciplinas"
import { readPedagogicalDocumentArtifact, streamPedagogicalDocument, PedagogicalDocumentError } from "@/lib/institutional-access/documents.server"
import { readNominalBatchKey } from "@/lib/documentos/rosterBatchPolicy"

import { pautaContentDisposition } from "@/lib/documentos/pauta-filename"
import { readPautaFilename } from "@/lib/documentos/pauta-filename.server"
export const dynamic = "force-dynamic"
export const revalidate = 0
export const fetchCache = "force-no-store"

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const supabase = await supabaseServerTyped<any>()
    const { data: userRes } = await supabase.auth.getUser()
    const user = userRes?.user
    if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 })

    const escolaId = await resolveEscolaIdForUser(supabase as any, user.id)
    if (!escolaId) return NextResponse.json({ ok: false, error: "Escola não encontrada" }, { status: 403 })

    const operation=await authorizePedagogicalOperation(supabase,escolaId,user.id,"documents.academic.read",[])
    const authz = operation.pedagogical?operation:await authorizeTurmasManage(supabase as any, escolaId, user.id)
    if (!authz.allowed) {
      return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 })
    }

    const { id: jobId } = await ctx.params
    const requestedTurma=new URL(req.url).searchParams.get("turma_id")
    if(requestedTurma!==null){
      if(!z.string().uuid().safeParse(jobId).success||!z.string().uuid().safeParse(requestedTurma).success)
        return NextResponse.json({ok:false,error:"Lote ou turma inválidos"},{status:400})
      // Only a new authenticated, tenant/polo-bound reader can authorize an
      // official pending reprint. The service key reads those exact attested
      // bytes; it never trusts a caller-supplied path.
      const {data:partial,error:partialError}=await supabase.rpc("pauta_lote_pdf_read_v1",{p_school:escolaId,p_job:jobId,p_turma:requestedTurma})
      if(partialError&&partialError.code!=="PGRST202")return NextResponse.json({ok:false,error:"Não foi possível autorizar a pauta."},{status:403})
      if(partial){
        if(typeof partial.pdf_path!=="string"||!partial.pdf_path.startsWith(escolaId+"/"+requestedTurma+"/")||!(/^[0-9a-f]{64}$/).test(partial.checksum))
          return NextResponse.json({ok:false,error:"Artefacto inválido"},{status:403})
        const {data:pdf,error}=await supabaseServerRole().storage.from("pautas_oficiais_fechadas").download(partial.pdf_path)
        if(error||!pdf)return NextResponse.json({ok:false,error:"Documento indisponível"},{status:404})
        const bytes=Buffer.from(await pdf.arrayBuffer())
        if(createHash("sha256").update(bytes).digest("hex")!==partial.checksum)return NextResponse.json({ok:false,error:"Documento inválido"},{status:409})
        return new Response(new Uint8Array(bytes),{headers:{"Content-Type":"application/pdf","Content-Disposition":pautaContentDisposition(await readPautaFilename(supabase,escolaId,requestedTurma)),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"sandbox; default-src 'none'","Referrer-Policy":"no-referrer"}})
      }
      if(operation.pedagogical && !partialError)return NextResponse.json({ok:false,error:"Pauta indisponível para esta turma."},{status:404})
    }
    if(operation.pedagogical){
      if(!/^[0-9a-f-]{36}$/i.test(jobId))return NextResponse.json({ok:false,error:"Lote inválido"},{status:400})
      if(new URL(req.url).searchParams.get("format")==="json"){
        await readPedagogicalDocumentArtifact(supabase,escolaId,jobId)
        return NextResponse.json({ok:true,download_url:`/api/secretaria/documentos-oficiais/lote/${jobId}/download`,expires_at:null},{headers:{"Cache-Control":"private, no-store"}})
      }
      const file=await streamPedagogicalDocument(supabase,escolaId,jobId)
      return new Response(file.body,{headers:{"Content-Type":"application/zip","Content-Disposition":'attachment; filename="documentos_academicos.zip"',"Cache-Control":"private, no-store","X-Artifact-Checksum":file.checksum}})
    }
    const { data: job, error } = await supabase
      .from("pautas_lote_jobs")
      .select("zip_path, manifest_path, zip_checksum_sha256, status, documento_tipo, idempotency_key, tipo, periodo_letivo_id, cancel_requested_at")
      .eq("id", jobId)
      .eq("escola_id", escolaId)
      .maybeSingle()

    if (error || !job) {
      return NextResponse.json({ ok: false, error: error?.message || "Lote não encontrado" }, { status: 404 })
    }

    const turmaParam = new URL(req.url).searchParams.get("turma_id")
    if (turmaParam !== null) {
      // Reprint only an existing canonical publication; never run a writer here.
      const turma = z.string().uuid().safeParse(turmaParam)
      if (!turma.success) return NextResponse.json({ ok: false, error: "Turma inválida" }, { status: 400 })
      if (job.status !== "SUCCESS" || job.cancel_requested_at || !job.periodo_letivo_id ||
          !["trimestral", "anual"].includes(job.tipo)) {
        return NextResponse.json({ ok: false, error: "Pauta indisponível para impressão" }, { status: 409 })
      }
      const { data: item, error: itemError } = await supabase.from("pautas_lote_itens")
        .select("pdf_path,checksum_sha256,status").eq("job_id", jobId).eq("turma_id", turma.data).maybeSingle()
      if (itemError) return NextResponse.json({ ok: false, error: "Não foi possível consultar o documento" }, { status: 500 })
      if (!item?.pdf_path || !item.checksum_sha256 || item.status !== "SUCCESS" ||
          !item.pdf_path.startsWith(escolaId + "/")) {
        return NextResponse.json({ ok: false, error: "Documento não disponível" }, { status: 404 })
      }
      const { data: official, error: officialError } = await supabase.from("pautas_oficiais")
        .select("id,pdf_path").eq("escola_id", escolaId).eq("turma_id", turma.data)
        .eq("periodo_letivo_id", job.periodo_letivo_id).eq("tipo", job.tipo)
        .eq("status", "SUCCESS").eq("pdf_path", item.pdf_path).maybeSingle()
      if (officialError) return NextResponse.json({ ok: false, error: "Não foi possível consultar a pauta" }, { status: 500 })
      if (!official?.id) return NextResponse.json({ ok: false, error: "Pauta oficial não disponível" }, { status: 404 })
      const { data: pdf, error: pdfError } = await supabase.storage
        .from("pautas_oficiais_fechadas").download(official.pdf_path).asStream()
      if (pdfError || !pdf) return NextResponse.json({ ok: false, error: "Não foi possível abrir o PDF" }, { status: 403 })
      return new Response(pdf,{headers:{"Content-Type":"application/pdf","Content-Disposition":pautaContentDisposition(await readPautaFilename(supabase,escolaId,turma.data)),"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":"sandbox; default-src 'none'"}})
    }

    if (!job.zip_path || job.status !== "SUCCESS" || job.cancel_requested_at) {
      return NextResponse.json({ ok: false, error: "ZIP ainda não disponível" }, { status: 409 })
    }

    if(!job.zip_path.startsWith(escolaId+"/"+jobId+"/")) return NextResponse.json({ok:false,error:"Artefacto inválido"},{status:403})
    const nominalPrefs = job.documento_tipo === "lista_nominal" ? readNominalBatchKey(job.idempotency_key) : null
    const nominalOrderLabel = nominalPrefs?.order === "nome_desc" ? "Z-A" : nominalPrefs?.order === "nome_asc" ? "A-Z" : "Chamada"
    const filename = job.documento_tipo === "lista_nominal" ? `Listas de Turmas - ${nominalOrderLabel}.zip` : "documentos_academicos.zip"
    const wantsJson = new URL(req.url).searchParams.get("format") === "json"
    if (wantsJson) {
      return NextResponse.json({
        ok: true, download_url: `/api/secretaria/documentos-oficiais/lote/${jobId}/download`, expires_at:null,
        checksum_sha256: job.zip_checksum_sha256, manifest_path: job.manifest_path,
      },{headers:{"Cache-Control":"private, no-store"}})
    }
    const {data:body,error:downloadError}=await supabase.storage.from("pautas_zip").download(job.zip_path).asStream()
    if(downloadError||!body)return NextResponse.json({ok:false,error:"Documento indisponível"},{status:403})
    return new Response(body,{headers:{"Content-Type":"application/zip","Content-Disposition":'attachment; filename="'+filename+'"',"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","X-Artifact-Checksum":String(job.zip_checksum_sha256??"")}})
  } catch (e) {
    if(e instanceof PedagogicalDocumentError)return NextResponse.json({ok:false,error:e.message},{status:e.status})
    const message = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
