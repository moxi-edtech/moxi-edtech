"use client";

import { useEffect, useMemo, useState } from "react";
import { GradeEntryGrid, type StudentGradeRow } from "@/components/professor/GradeEntryGrid";
import { requiredGradeComponents, gradeComponentFields } from "@/lib/academico/grade-completeness";

type Props = { anoLetivo: number; onAddRows: (rows: Record<string, unknown>[]) => void };
type Turma = { id: string; turma_nome?: string; nome?: string; ano_letivo?: number };
type Disciplina = { id: string; disciplina?: { id?: string; nome?: string } | null };
type GradePayload = { matricula_id: string; numero_processo: string | null; numero_chamada: number | null; nome: string; notas: Record<string, number | null>; isencoes?: string[] };
type Avaliacao = { id: string; nome: string; tipo: string; trimestre: number; nota_max: number | null };

export function RetroactiveGradeGrid({ anoLetivo, onAddRows }: Props) {
  const [turmas, setTurmas] = useState<Turma[]>([]);
  const [disciplinas, setDisciplinas] = useState<Disciplina[]>([]);
  const [turmaId, setTurmaId] = useState("");
  const [offeringId, setOfferingId] = useState("");
  const disciplinaId=disciplinas.find(d=>d.id===offeringId)?.disciplina?.id??"";
  const [trimestre, setTrimestre] = useState("1");
  const [avaliacoes, setAvaliacoes] = useState<Avaliacao[]>([]);
  const [selectedAvaliacao, setSelectedAvaliacao] = useState("");
  const [students, setStudents] = useState<GradePayload[]>([]);
  const [editedRows, setEditedRows] = useState<StudentGradeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const context=JSON.stringify([anoLetivo,turmaId,offeringId,trimestre]);
  const [loadedContext,setLoadedContext]=useState<string|null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTurmaId(""); setOfferingId(""); setStudents([]); setDisciplinas([]);
    fetch(`/api/secretaria/turmas-simples?ano=${anoLetivo}`, { cache: "no-store" }).then((r) => r.json()).then((j) => setTurmas(j.items ?? [])).catch(() => setTurmas([]));
  }, [anoLetivo]);

  useEffect(() => {
    setOfferingId(""); setStudents([]);
    if (!turmaId) return;
    fetch(`/api/secretaria/turmas/${turmaId}/disciplinas`, { cache: "no-store" }).then((r) => r.json()).then((j) => setDisciplinas(j.items ?? [])).catch(() => setDisciplinas([]));
  }, [turmaId]);

  useEffect(() => {
    setLoadedContext(null);setStudents([]); setEditedRows([]); setAvaliacoes([]); setSelectedAvaliacao(""); setError(null);
    if (!turmaId || !disciplinaId || !offeringId) {setLoading(false);return;}
    const abort=new AbortController();
    setLoading(true);
    const params = new URLSearchParams({ turma_id: turmaId, disciplina_id: disciplinaId, turma_disciplina_id:offeringId, ano_letivo: String(anoLetivo), trimestre });
    fetch(`/api/secretaria/operacoes-academicas/virada/notas/grid?${params}`, { cache: "no-store",signal:abort.signal }).then(async r => {
      const j=await r.json();
      if(abort.signal.aborted)return;
      if (!r.ok || !j.ok || j.turma_disciplina_id!==offeringId) throw new Error(j.error || "Falha ao carregar grelha");
      setAvaliacoes(j.avaliacoes ?? []); setSelectedAvaliacao(j.avaliacoes?.[0]?.id ?? ""); setStudents(j.alunos ?? []);setLoadedContext(context);
    }).catch((e) => {if(!abort.signal.aborted)setError(e instanceof Error ? e.message : String(e))}).finally(() => {if(!abort.signal.aborted)setLoading(false)});
    return ()=>abort.abort();
  }, [anoLetivo, turmaId, disciplinaId, offeringId,trimestre,context]);

  const selected=avaliacoes.find(a=>a.id===selectedAvaliacao);
  const field=gradeComponentFields[requiredGradeComponents(selected?[selected.tipo]:[])?.[0]??"MAC"];
  // For a nonstandard persisted assessment, the field is only a local storage
  // adapter. Its real label, scale and ID are always those of the original instrument.
  const singleAssessment=useMemo(()=>selected?{key:field,label:selected.tipo||selected.nome}:undefined,[field,selected]);
  const max=selected?.nota_max;
  const gridData = useMemo<StudentGradeRow[]>(() => students.map((student,index)=>({id:student.matricula_id,numero:student.numero_chamada??index+1,nome:student.nome,mac1:null,npp1:null,npt1:null,mt1:null,[field]:student.notas[selectedAvaliacao]??null,is_isento:student.isencoes?.includes(selectedAvaliacao)??false,_status:"synced"})),[students,selectedAvaliacao,field]);
  useEffect(()=>setEditedRows([]),[selectedAvaliacao]);

  const addRows = (rows: StudentGradeRow[]) => {
    if (loadedContext!==context || !selected || typeof max!=="number" || !Number.isFinite(max) || max<=0)return;
    const byId = new Map(students.map((student) => [student.matricula_id, student]));
    const payload:Record<string,unknown>[]=[];
    for(const row of rows){
      const original=byId.get(row.id);
      if(!original||row.is_isento)continue;
      const value=row[field], previous=original.notas[selected.id]??null;
      if(value===previous)continue;
      if(typeof value!=="number"||!Number.isFinite(value)||value<0||value>max){setError("Introduza uma nota válida na escala da avaliação. Apagar não elimina uma nota histórica.");return;}
      payload.push({matricula_id:row.id,numero_processo:original.numero_processo,avaliacao_id:selected.id,nota:value});
    }
    if(payload.length){onAddRows(payload);setError(null);}else setError("Nenhuma nota alterada para adicionar ao lote.");
  };

  return <section className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/30 p-4">
    <div><h4 className="text-sm font-semibold text-foreground">Lançamento retroativo em grelha</h4><p className="text-xs text-muted-foreground">Selecione a turma e disciplina do ano de origem. A alteração só entra no lote após validação.</p></div>
    <div className="grid gap-2 md:grid-cols-4">
      <select value={turmaId} onChange={(e) => setTurmaId(e.target.value)} className="rounded border bg-card px-2 py-2 text-xs"><option value="">Turma de origem</option>{turmas.map((t) => <option key={t.id} value={t.id}>{t.turma_nome || t.nome}</option>)}</select>
      <select value={offeringId} onChange={(e) => setOfferingId(e.target.value)} disabled={!turmaId} className="rounded-xl border bg-card px-2 py-2 text-xs"><option value="">Disciplina</option>{disciplinas.map((d) => <option key={d.id} value={d.id}>{d.disciplina?.nome || d.id}</option>)}</select>
      <select value={trimestre} onChange={(e) => setTrimestre(e.target.value)} className="rounded border bg-card px-2 py-2 text-xs"><option value="1">Trimestre 1</option><option value="2">Trimestre 2</option><option value="3">Trimestre 3</option></select>
      <select value={selectedAvaliacao} onChange={(e) => setSelectedAvaliacao(e.target.value)} disabled={!avaliacoes.length} className="rounded border bg-card px-2 py-2 text-xs"><option value="">Avaliação</option>{avaliacoes.map((a) => <option key={a.id} value={a.id}>{a.nome || a.tipo}</option>)}</select>
    </div>
    {error && <p className="text-xs text-rose-600">{error}</p>}
    {loading ? <p className="text-xs text-muted-foreground">A carregar alunos e notas...</p> : loadedContext===context && gridData.length > 0 && selected && typeof max==="number" && Number.isFinite(max) && max>0 ? <><GradeEntryGrid key={`${turmaId}:${offeringId}:${trimestre}:${selectedAvaliacao}`} initialData={gridData} title="Notas do ano de origem" subtitle={`${selected.nome||selected.tipo} · ${anoLetivo}`} onDataChange={setEditedRows} singleAssessment={singleAssessment} notaMaxima={max} showIsento={false} /><button type="button" onClick={() => addRows(editedRows.length > 0 ? editedRows : gridData)} className="rounded-xl bg-klasse-gold px-3 py-2 text-xs font-semibold text-white">Adicionar notas editadas ao lote</button></> : disciplinaId ? <p className="text-xs text-muted-foreground">Nenhum aluno ou avaliação encontrada para esta seleção.</p> : null}
  </section>;
}
