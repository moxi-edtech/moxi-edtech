import "server-only";
import Link from "next/link";
import { Eye } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { academicAlunoListHref, academicAlunoListState } from "@/lib/aluno/academic-list-navigation";
import { pedagogicalActiveHref } from "@/lib/institutional-access/director-routes";

type Props = {
  db: SupabaseClient<Database>;
  school: string;
  previous: { id: string; ano: number | null };
  current: string;
  area: "historicos" | "finalistas" | "pos-virada";
  page: unknown;
  finalists: boolean;
};
type RecordRow = { id: string; aluno_id: string; matricula_id: string; turma_id: string; tipo?: string };
const actions = "inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-3 text-sm font-semibold text-klasse-green hover:bg-muted";
const titles = {historicos:"Históricos por fechar",finalistas:"Finalistas a aguardar destino","pos-virada":"Pendências académicas pós-virada"};

export default async function TransitionReview({db,school,previous,current,area,page,finalists}:Props) {
  const index = typeof page==="string" && /^[1-9][0-9]{0,3}$/.test(page) ? Number(page) : 1;
  const start=(index-1)*25;
  const base=pedagogicalActiveHref(school,area);
  const heading=<h1 className="text-xl font-semibold text-klasse-green">{titles[area]}</h1>;
  const unavailable=<section className="space-y-3">{heading}<p role="alert">Não foi possível confirmar os registos deste ano lectivo.</p></section>;
  if (!previous.ano || (area==="finalistas" && !finalists)) return unavailable;
  const result=area==="finalistas"
    ? await (db as any).from("vw_pedagogical_finalists_pending_v1")
        .select("id,aluno_id,matricula_id,turma_id,tipo").eq("escola_id",school)
        .eq("origem_session_id",previous.id).eq("destino_session_id",current)
        .order("id").range(start,start+25)
    : area==="pos-virada"
    ? await db.from("matriculas").select("id,aluno_id,matricula_id:id,turma_id")
        .eq("escola_id",school).eq("session_id",previous.id).eq("ano_letivo",previous.ano)
        .eq("ativo",false).eq("status","pendente").not("turma_id","is",null)
        .order("created_at").order("id").range(start,start+25)
    : await db.from("historico_anos").select("id,aluno_id,matricula_id,turma_id")
        .eq("escola_id",school).eq("ano_letivo_id",previous.id).eq("ano_letivo",previous.ano)
        .eq("snapshot_status","aberto").order("id").range(start,start+25);
  if (result.error || !Array.isArray(result.data)) return unavailable;
  const rows:RecordRow[]=result.data.slice(0,25);
  const year=area==="finalistas"?current:previous.id;
  const [enrolments,classes]=rows.length ? await Promise.all([
    db.from("matriculas").select("id,aluno_id,numero_matricula").eq("escola_id",school)
      .eq("session_id",year).in("id",rows.map(row=>row.matricula_id)),
    db.from("turmas").select("id,nome").eq("escola_id",school).eq("session_id",previous.id)
      .eq("ano_letivo_id",previous.id).in("id",[...new Set(rows.map(row=>row.turma_id))]),
  ]) : [null,null];
  const records=rows.map(row=>{
    const enrolment=enrolments?.data?.find(item=>item.id===row.matricula_id && item.aluno_id===row.aluno_id);
    const group=classes?.data?.find(item=>item.id===row.turma_id);
    if (!enrolment || !group) return null;
    const state=academicAlunoListState({ano_letivo_id:year});
    return <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div><p className="font-semibold">{group.nome}</p>
        <p className="text-muted-foreground">{enrolment.numero_matricula ? "Matrícula "+enrolment.numero_matricula : "Sem número de matrícula"}
        {row.tipo==="FIM_PRIMARIO"?" · Fim do primário":row.tipo==="FIM_I_CICLO"?" · Fim do I ciclo":row.tipo==="PRE_ESCOLAR"?" · Pré-escolar":""}</p>
      </div>
      <Link className={actions} href={academicAlunoListHref(school,state,row.aluno_id)}><Eye size={16} aria-hidden/>Ver percurso</Link>
    </li>;
  });
  if (enrolments?.error || classes?.error || records.some(item=>!item)) return unavailable;
  return <section className="space-y-4 text-sm">
    {heading}
    <p className="text-muted-foreground">Ano de origem {previous.ano}/{previous.ano+1}</p>
    {area==="historicos" && <Link className={actions} href={pedagogicalActiveHref(school,"pos-virada")}>Decisões pendentes</Link>}
    {area==="pos-virada" && <div className="flex flex-wrap gap-3">
      <Link className={actions} href={pedagogicalActiveHref(school,"historicos")}>{titles.historicos}</Link>
      {finalists && <Link className={actions} href={pedagogicalActiveHref(school,"finalistas")}>{titles.finalistas}</Link>}
      <h2 className="w-full font-semibold">Matrículas inactivas com decisão pendente</h2>
    </div>}
    {records.length ? <ul className="divide-y divide-border rounded-xl border border-border bg-card">{records}</ul>
      : <p role="status">Sem registos nesta página.</p>}
    <nav aria-label="Paginação" className="flex gap-3">
      {index>1 && <Link className={actions} href={base+"?page="+(index-1)}>Anterior</Link>}
      {result.data.length>25 && index<9999 && <Link className={actions} href={base+"?page="+(index+1)}>Seguinte</Link>}
    </nav>
  </section>;
}
