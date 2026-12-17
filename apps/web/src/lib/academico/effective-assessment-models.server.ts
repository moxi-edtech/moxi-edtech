import type { SupabaseClient } from "@supabase/supabase-js";
import { groupEffectiveOffers, type EffectiveOffer } from "./effective-assessment-models";
import { resolveAcademicYearScope } from "@/lib/academic-year/context";

/** RLS-bound reader. No model fallback, mutations or per-offering RPCs. */
export async function readEffectiveAssessmentModels(db: SupabaseClient, escolaId: string, yearId: string | null) {
  const year = await resolveAcademicYearScope(db, { escolaId, requestedAcademicYearId: yearId });
  const turmas: any[] = [];
  for (let offset=0;;offset+=50) {
    const {data,error}=await db.from("turmas").select("id,nome,curso_id,classe_id,cursos(nome),classes(nome)")
      .eq("escola_id",escolaId).eq("session_id",year.id).eq("status_validacao","ativo").order("id").range(offset,offset+49);
    if(error) throw error;
    turmas.push(...(data??[]));
    if((data?.length??0)<50) break;
    if(offset>=4950) throw new Error("Há demasiadas turmas. Seleccione outro ano lectivo.");
  }
  const offers: EffectiveOffer[]=[];
  for(let i=0;i<turmas.length;i+=50){
    const batch=turmas.slice(i,i+50), byId=new Map(batch.map(t=>[t.id,t]));
    for(let offset=0;;offset+=50){
      const {data,error}=await db.from("turma_disciplinas").select("id,turma_id,avaliacao_modelo_snapshot,periodos_ativos,curso_matriz(id,escola_id,curso_id,classe_id,ativo,disciplinas_catalogo!curso_matriz_disciplina_id_fkey(nome),curso_curriculos(escola_id,ano_letivo_id,status)),avaliacoes(tipo,nota_max,ano_letivo,escola_id)")
        .eq("escola_id",escolaId).in("turma_id",batch.map(t=>t.id)).order("id").range(offset,offset+49);
      if(error) throw error;
      for(const row of (data??[]) as any[]){
        const turma=byId.get(row.turma_id);
        if(!turma) throw new Error("Oferta fora do contexto.");
        const matriz=row.curso_matriz, curriculo=matriz?.curso_curriculos;
        const published=matriz?.escola_id===escolaId && matriz?.curso_id===turma.curso_id && matriz?.classe_id===turma.classe_id && matriz?.ativo===true && curriculo?.escola_id===escolaId && curriculo?.ano_letivo_id===year.id && curriculo?.status==="published";
        const evaluations = (row.avaliacoes ?? []).filter((a:any) => a.escola_id === escolaId && Number(a.ano_letivo) === year.ano);
        offers.push({id:row.id,turmaId:turma.id,turma:turma.nome??"Turma",cursoId:turma.curso_id??"",curso:turma.cursos?.nome??"Curso por configurar",
          classeId:turma.classe_id??"",classe:turma.classes?.nome??"Classe por configurar",disciplina:matriz?.disciplinas_catalogo?.nome??"Disciplina por configurar",published,
          snapshot:row.avaliacao_modelo_snapshot,periodos:row.periodos_ativos??null,escalas:evaluations.filter((a:any)=>a.nota_max !== null && Number.isFinite(Number(a.nota_max))).map((a:any)=>Number(a.nota_max)),instrumentos:evaluations.filter((a:any)=>typeof a.tipo==="string" && a.tipo.trim()).map((a:any)=>a.tipo.trim())});
      }
      if((data?.length??0)<50) break;
      if(offset>=4950) throw new Error("Há demasiadas ofertas para esta consulta.");
    }
  }
  const covered=new Set(offers.map(o=>o.turmaId));
  return {anoLetivoId:year.id,anoLectivo:`${year.ano}/${year.ano+1}`,groups:groupEffectiveOffers(offers),turmasSemOfertas:turmas.filter(t=>!covered.has(t.id)).map(t=>({id:t.id,nome:t.nome??"Turma"}))};
}
