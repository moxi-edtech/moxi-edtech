import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { recordAuditServer } from "@/lib/audit";
import { authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { previewNotaImport } from "@/lib/virada/notas-import";
import { originalAssessmentAllowed } from "@/lib/academico/avaliacao-utils";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const Body = z.object({
  ano_letivo: z.number().int().min(2000).max(2200),
  origem: z.enum(["PLANILHA", "MANUAL", "API"]),
  rows: z.array(z.unknown()).min(1).max(5_000),
});

function chunks<T>(values: T[], size = 200) {
  return Array.from({ length: Math.ceil(values.length / size) }, (_, index) =>
    values.slice(index * size, (index + 1) * size),
  );
}

export async function POST(request: Request) {
  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 200) {
    return NextResponse.json({ ok: false, error: "Idempotency-Key obrigatório (8–200 caracteres)." }, { status: 400 });
  }

  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth?.user;
  if (!user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

  const escolaId = await resolveEscolaIdForUser(supabase, user.id);
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola inválida" }, { status: 403 });

  const authz = await authorizeEscolaAction(supabase, escolaId, user.id, ["configurar_escola"]);
  if (!authz.allowed) {
    return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });
  }

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message || "Dados inválidos" }, { status: 400 });
  }

  const preview = previewNotaImport(parsed.data.rows);
  const checksum = createHash("sha256").update(JSON.stringify(parsed.data.rows)).digest("hex");

  const { data: existing } = await supabase
    .from("virada_importacoes")
    .select("id, status, checksum, resumo")
    .eq("escola_id", escolaId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existing) {
    if (existing.checksum !== checksum) {
      return NextResponse.json({ ok: false, error: "Idempotency-Key já usada com conteúdo diferente." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, reused: true, importacao: existing });
  }

  const matriculaIds = [...new Set(preview.validas.map((row) => row.matricula_id).filter(Boolean))] as string[];
  const processos = [...new Set(preview.validas.map((row) => row.numero_processo).filter(Boolean))] as string[];
  const [matriculasByIdResults, alunosResults] = await Promise.all([
    Promise.all(chunks(matriculaIds).map((ids) =>
      supabase
        .from("matriculas")
        .select("id,aluno_id,turma_id")
        .eq("escola_id", escolaId)
        .eq("ano_letivo", parsed.data.ano_letivo)
        .in("id", ids),
    )),
    Promise.all(chunks(processos).map((values) =>
      supabase
        .from("alunos")
        .select("id,numero_processo")
        .eq("escola_id", escolaId)
        .in("numero_processo", values),
    )),
  ]);

  if (matriculasByIdResults.some((result) => result.error) || alunosResults.some((result) => result.error)) {
    return NextResponse.json({ ok: false, error: "Falha ao validar alunos e matrículas." }, { status: 500 });
  }

  const matriculasById = new Map(
    matriculasByIdResults
      .flatMap((result) => result.data ?? [])
      .map((row) => [row.id, row] as const),
  );
  const alunosByProcesso = new Map(
    alunosResults
      .flatMap((result) => result.data ?? [])
      .filter((row) => row.numero_processo)
      .map((row) => [row.numero_processo as string, row.id] as const),
  );
  const alunoIds = [...new Set(alunosByProcesso.values())];
  const matriculasByAlunoResults = await Promise.all(chunks(alunoIds).map((ids) =>
    supabase
      .from("matriculas")
      .select("id,aluno_id,turma_id")
      .eq("escola_id", escolaId)
      .eq("ano_letivo", parsed.data.ano_letivo)
      .in("aluno_id", ids),
  ));
  if (matriculasByAlunoResults.some((result) => result.error)) {
    return NextResponse.json({ ok: false, error: "Falha ao validar matrículas dos alunos." }, { status: 500 });
  }

  const matriculasByAluno = new Map<string, Array<{ id: string; aluno_id: string; turma_id: string }>>();
  for (const matricula of matriculasByAlunoResults.flatMap((result) => result.data ?? [])) {
    const current = matriculasByAluno.get(matricula.aluno_id) ?? [];
    current.push(matricula);
    matriculasByAluno.set(matricula.aluno_id, current);
  }
  const resolvedByLine = new Map(preview.validas.map((row) => {
    const direct = row.matricula_id ? matriculasById.get(row.matricula_id) : undefined;
    const alunoId = row.numero_processo ? alunosByProcesso.get(row.numero_processo) : undefined;
    // Explicit enrollment identity must never be silently replaced.
    const candidates = row.matricula_id
      ? direct && (!row.numero_processo || (alunoId && direct.aluno_id === alunoId)) ? [direct] : []
      : alunoId ? (matriculasByAluno.get(alunoId) ?? []) : [];
    return [row.linha, candidates.length === 1 ? candidates[0] : null] as const;
  }));
  // Validate actual source instruments before marking any batch VALIDADO.
  // Approval/application still rechecks scope and database grade guards.
  const assessmentIds=[...new Set(preview.validas.filter(row=>row.nota!=null).map(row=>row.avaliacao_id).filter(Boolean))] as string[];
  const assessmentResults=await Promise.all(chunks(assessmentIds).map(ids=>supabase.from("avaliacoes")
    .select("id,turma_disciplina_id,ano_letivo,trimestre,tipo,nota_max").eq("escola_id",escolaId).eq("ano_letivo",parsed.data.ano_letivo).in("id",ids)));
  if(assessmentResults.some(r=>r.error))return NextResponse.json({ok:false,error:"Não foi possível confirmar as avaliações de origem."},{status:503});
  const assessmentById=new Map(assessmentResults.flatMap(r=>r.data??[]).map(row=>[row.id,row] as const));
  const offerIds=[...new Set([...assessmentById.values()].map(row=>row.turma_disciplina_id).filter(Boolean))] as string[];
  const offerResults=await Promise.all(chunks(offerIds).map(ids=>supabase.from("turma_disciplinas")
    .select("id,turma_id,avaliacao_modelo_snapshot,periodos_ativos").eq("escola_id",escolaId).in("id",ids)));
  if(offerResults.some(r=>r.error))return NextResponse.json({ok:false,error:"Não foi possível confirmar as ofertas de origem."},{status:503});
  const offerById=new Map(offerResults.flatMap(r=>r.data??[]).map(row=>[row.id,row] as const));
  const invalidAssessments=new Set<number>();
  for(const row of preview.validas){
    if(row.nota==null)continue;
    const enrollment=resolvedByLine.get(row.linha), instrument=assessmentById.get(row.avaliacao_id??"");
    const offer=offerById.get(instrument?.turma_disciplina_id??"");
    try{
      if(!enrollment||!instrument||!offer||offer.turma_id!==enrollment.turma_id||
        typeof instrument.nota_max!=="number"||!Number.isFinite(instrument.nota_max)||instrument.nota_max<=0||row.nota>instrument.nota_max||
        !originalAssessmentAllowed(offer.avaliacao_modelo_snapshot,instrument.trimestre,instrument.tipo,offer.periodos_ativos))
        invalidAssessments.add(row.linha);
    }catch{invalidAssessments.add(row.linha);}
  }
  const semCorrespondencia = [...resolvedByLine.values()].filter((row) => !row).length;

  const resumo = {
    total: preview.total,
    validas: preview.validas.length,
    rejeitadas: preview.rejeitadas.length+invalidAssessments.size,
    duplicadas: preview.duplicadas.length,
    sem_correspondencia: semCorrespondencia,
  };
  const status = preview.rejeitadas.length === 0
    && preview.duplicadas.length === 0
    && semCorrespondencia === 0
    && invalidAssessments.size === 0
    ? "VALIDADO"
    : "RASCUNHO";

  const { data: batch, error: batchError } = await supabase
    .from("virada_importacoes")
    .insert({
      escola_id: escolaId,
      ano_letivo_origem: parsed.data.ano_letivo,
      origem: parsed.data.origem,
      status,
      idempotency_key: idempotencyKey,
      checksum,
      resumo,
      criado_por: user.id,
    })
    .select("id, status, checksum, resumo")
    .single();

  if (batchError || !batch) {
    return NextResponse.json({ ok: false, error: batchError?.message || "Falha ao criar lote." }, { status: 400 });
  }

  const rejectedByLine = new Map(preview.rejeitadas.map((row) => [row.linha, row]));
  const duplicateByLine = new Map(preview.duplicadas.map((row) => [row.linha, row]));
  const validByLine = new Map(preview.validas.map((row) => [row.linha, row]));
  const lines = parsed.data.rows.map((raw, index) => {
    const linha = index + 2;
    const rejected = rejectedByLine.get(linha);
    const duplicate = duplicateByLine.get(linha);
    const valid = validByLine.get(linha);
    const resolved = resolvedByLine.get(linha);
    const correspondenceError = valid && !resolved ? ["Matrícula única não encontrada para a escola e ano letivo."] : [];
    return {
      importacao_id: batch.id,
      escola_id: escolaId,
      linha,
      status: rejected || invalidAssessments.has(linha) ? "REJEITADA" : duplicate ? "DUPLICADA" : !resolved ? "SEM_CORRESPONDENCIA" : "VALIDA",
      chave: valid?.chave ?? duplicate?.chave ?? null,
      aluno_id: resolved?.aluno_id ?? null,
      matricula_id: resolved?.id ?? null,
      raw_data: raw,
      normalized_data: valid ? { ...valid, aluno_id: resolved?.aluno_id, matricula_id: resolved?.id } : null,
      erros: rejected?.erros ?? (invalidAssessments.has(linha)?["Avaliação fora do contrato, escala ou matrícula de origem."]:correspondenceError),
    };
  });

  const { error: linesError } = await supabase.from("virada_importacao_linhas").insert(lines);
  if (linesError) {
    return NextResponse.json({ ok: false, error: linesError.message, importacao_id: batch.id }, { status: 400 });
  }

  recordAuditServer({
    escolaId,
    portal: "secretaria",
    acao: "VIRADA_NOTAS_STAGE",
    entity: "virada_importacoes",
    entityId: batch.id,
    details: { origem: parsed.data.origem, ano_letivo: parsed.data.ano_letivo, ...resumo },
  }).catch(() => null);

  return NextResponse.json({ ok: true, reused: false, importacao: batch });
}
