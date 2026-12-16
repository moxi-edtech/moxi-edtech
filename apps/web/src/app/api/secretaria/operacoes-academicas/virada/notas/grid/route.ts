import { NextRequest, NextResponse } from "next/server";
import { originalAssessmentAllowed } from "@/lib/academico/avaliacao-utils";
import { authorizeEscolaAction } from "@/lib/escola/disciplinas";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const supabase = await supabaseServerTyped<any>();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
  const escolaId = await resolveEscolaIdForUser(supabase, auth.user.id);
  if (!escolaId) return NextResponse.json({ ok: false, error: "Escola inválida" }, { status: 403 });
  const authz = await authorizeEscolaAction(supabase, escolaId, auth.user.id, ["configurar_escola"]);
  if (!authz.allowed) return NextResponse.json({ ok: false, error: authz.reason || "Sem permissão" }, { status: 403 });

  const params = request.nextUrl.searchParams;
  const turmaId = params.get("turma_id");
  const disciplinaId = params.get("disciplina_id");
  const offeringId = params.get("turma_disciplina_id");
  const anoLetivo = Number(params.get("ano_letivo"));
  const trimestre = Number(params.get("trimestre") || 1);
  if (!turmaId || !disciplinaId || !Number.isInteger(anoLetivo) || !Number.isInteger(trimestre) || trimestre < 1 || trimestre > 3) {
    return NextResponse.json({ ok: false, error: "turma_id, disciplina_id, ano_letivo e trimestre são obrigatórios" }, { status: 400 });
  }

  const { data: turma } = await supabase.from("turmas").select("id,ano_letivo,curso_id,classe_id").eq("id", turmaId).eq("escola_id", escolaId).maybeSingle();
  if (!turma || Number(turma.ano_letivo) !== anoLetivo) return NextResponse.json({ ok: false, error: "Turma não pertence ao ano letivo selecionado" }, { status: 404 });

  // The selected historical offering, not today's active matrix, owns the instruments.
  let assignments = supabase.from("turma_disciplinas").select("id,curso_matriz_id,avaliacao_modelo_snapshot,periodos_ativos,curso_matriz!inner(id,disciplina_id,escola_id)")
    .eq("escola_id",escolaId).eq("turma_id",turmaId).eq("curso_matriz.escola_id",escolaId).eq("curso_matriz.disciplina_id",disciplinaId);
  if (offeringId) assignments=assignments.eq("id",offeringId);
  const {data:offers,error:offerError}=await assignments.limit(2);
  if (offerError) return NextResponse.json({ok:false,error:"Não foi possível confirmar a oferta de origem."},{status:503});
  if (offers?.length!==1) return NextResponse.json({ok:false,error:"Seleccione uma oferta curricular inequívoca do ano de origem."},{status:409});
  const offer=offers[0], turmaDisciplinaId=offer.id;

  const [avaliacoesRes, matriculasRes] = await Promise.all([
    supabase.from("avaliacoes").select("id,nome,tipo,trimestre,nota_max").eq("escola_id", escolaId).eq("turma_disciplina_id", turmaDisciplinaId).eq("ano_letivo", anoLetivo).eq("trimestre", trimestre).order("tipo", { ascending: true }),
    supabase.from("matriculas").select("id,aluno_id,numero_chamada,status,alunos:aluno_id(id,nome,nome_completo,numero_processo)").eq("escola_id", escolaId).eq("turma_id", turmaId).eq("ano_letivo", anoLetivo).not("status", "in", "(rascunho,indefinido)").order("numero_chamada", { ascending: true, nullsFirst: false }).limit(101),
  ]);
  if (avaliacoesRes.error || matriculasRes.error) return NextResponse.json({ ok: false, error: avaliacoesRes.error?.message || matriculasRes.error?.message }, { status: 400 });

  if ((matriculasRes.data??[]).length>100) return NextResponse.json({ok:false,error:"A turma excede o limite seguro da grelha."},{status:409});
  let allowed: any[];
  try {
    allowed=(avaliacoesRes.data??[]).filter((row:any)=>originalAssessmentAllowed(offer.avaliacao_modelo_snapshot,trimestre,row.tipo,offer.periodos_ativos));
  } catch {
    return NextResponse.json({ok:false,error:"Modelo de avaliação de origem indisponível."},{status:409});
  }
  const avaliacaoIds = allowed.map(row => row.id);
  const matriculaIds = (matriculasRes.data ?? []).map((row: any) => row.id);
  const notas:any[]=[];
  // Batch by instrument so historical marks are not truncated by PostgREST's default limit.
  for(let offset=0;offset<avaliacaoIds.length;offset+=5){
    if(!matriculaIds.length)break;
    const result=await supabase.from("notas").select("avaliacao_id,matricula_id,valor,is_isento").eq("escola_id",escolaId).in("avaliacao_id",avaliacaoIds.slice(offset,offset+5)).in("matricula_id",matriculaIds);
    if(result.error)return NextResponse.json({ok:false,error:"Não foi possível consultar as notas de origem."},{status:503});
    notas.push(...(result.data??[]));
  }
  const notaByKey = new Map((notas ?? []).map((row: any) => [`${row.matricula_id}:${row.avaliacao_id}`, row.valor]));

  return NextResponse.json({
    ok: true,
    turma_disciplina_id: turmaDisciplinaId,
    avaliacoes: allowed,
    alunos: (matriculasRes.data ?? []).map((row: any) => {
      const aluno = Array.isArray(row.alunos) ? row.alunos[0] : row.alunos;
      return {
        matricula_id: row.id,
        aluno_id: row.aluno_id,
        numero_processo: aluno?.numero_processo ?? null,
        numero_chamada: row.numero_chamada,
        nome: aluno?.nome_completo || aluno?.nome || row.aluno_id,
        status: row.status,
        notas: Object.fromEntries(avaliacaoIds.map((id: string) => [id, notaByKey.get(`${row.id}:${id}`) ?? null])),
        isencoes: notas.filter(n=>n.matricula_id===row.id&&n.is_isento).map(n=>n.avaliacao_id),
      };
    }),
  });
}
