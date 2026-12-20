"use client";
import { useEffect,useMemo,useState } from "react";
import { DisciplinaModal,type DisciplinaForm } from "./_components/DisciplinaModal";
import { fetchCurriculumRows,saveDraftMatrixFields } from "@/lib/academico/curriculum-class-client";
import type { SetupCurriculumTarget } from "@/lib/setupStateContract";

const NO_CLASS_OPTIONS: Array<{id:string;nome:string}> = [];
type DraftRow = {
  id:string; disciplina_id:string; curriculo_id:string; curriculo_status:string; classe_id:string; curso_id:string;
  nome:string; sigla?:string; area?:string|null; carga_horaria_semanal?:number; carga_horaria?:number;
  classificacao?:DisciplinaForm["classificacao"]; tipo?:string; grupo_opcao_turma?:string|null; periodos_ativos?:number[];
  entra_no_horario?:boolean; is_avaliavel?:boolean; conta_para_media_med?:boolean;
  avaliacao_mode?:DisciplinaForm["avaliacao"]["mode"]; avaliacao_disciplina_id?:string|null; modelo_excecao_id?:string|null;
  avaliacao_modelo_id?:string|null; status_completude?:string;
};
export default function PendingCurriculumDraft({escolaId,yearId,target,onClose}:{escolaId:string;yearId:string;target:SetupCurriculumTarget;onClose:()=>void}){
  const [rows,setRows]=useState<DraftRow[]|null>(null);
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  const [editing,setEditing]=useState<DraftRow|null>(null);
  useEffect(()=>{
    if(!target.curso_id||!target.classe_id)return;
    const controller=new AbortController();
    setError("");setRows(null);
    fetchCurriculumRows(escolaId,target.curso_id,yearId,target.classe_id,controller.signal).then(all=>{
      if(controller.signal.aborted)return;
      const draft=all.filter(row=>row.curriculo_status==="draft");
      if(draft.some(row=>row.classe_id!==target.classe_id||row.curso_id!==target.curso_id)||new Set(draft.map(row=>row.curriculo_id)).size>1)
        throw new Error("Não foi possível confirmar o rascunho desta classe.");
      setRows(draft);
    }).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível carregar as disciplinas.");});
    return ()=>controller.abort();
  },[escolaId,yearId,target.curso_id,target.classe_id,revision]);
  const initial=useMemo<DisciplinaForm|null>(()=>editing?{
    id:editing.id,nome:editing.nome,codigo:editing.sigla??editing.nome.slice(0,6).toUpperCase(),
    area:editing.area??null,carga_horaria_semanal:Number(editing.carga_horaria_semanal??editing.carga_horaria??0),
    classificacao:editing.classificacao??(editing.tipo==="core"?"core":"complementar"),
    grupo_opcao_turma:editing.grupo_opcao_turma??null,
    periodos_ativos:editing.periodos_ativos??[1,2,3],periodo_mode:editing.periodos_ativos?.length?"custom":"ano",
    entra_no_horario:editing.entra_no_horario??true,is_avaliavel:editing.is_avaliavel??true,conta_para_media_med:editing.conta_para_media_med??true,
    avaliacao:{mode:editing.avaliacao_mode??"inherit_school",base_id:editing.avaliacao_disciplina_id??null},
    modelo_excecao_id:editing.modelo_excecao_id??editing.avaliacao_modelo_id??null,
  }:null,[editing]);
  async function save(form:DisciplinaForm){
    if(!editing)return;
    try{
      setError("");
      await saveDraftMatrixFields(escolaId,editing.id,yearId,editing.curriculo_id,{
        carga_horaria_semanal:form.carga_horaria_semanal,carga_horaria:form.carga_horaria_semanal,
        classificacao:form.classificacao,grupo_opcao_turma:form.grupo_opcao_turma,
        periodos_ativos:form.periodos_ativos,entra_no_horario:form.entra_no_horario,
        conta_para_media_med:form.conta_para_media_med,avaliacao_mode:form.avaliacao.mode,
        avaliacao_disciplina_id:form.avaliacao.mode==="inherit_disciplina"?form.avaliacao.base_id??null:null,
        avaliacao_modelo_id:form.avaliacao.mode==="custom"?form.modelo_excecao_id??null:null,
        modelo_excecao_id:form.avaliacao.mode==="custom"?form.modelo_excecao_id??null:null,
      });
      setEditing(null);setRevision(n=>n+1);
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível guardar.");throw e;}
  }
  if(editing&&initial)return <div className="space-y-2">
    {error&&<p role="alert" className="text-red-600">{error}</p>}
    <DisciplinaModal embedded matrixOnly open mode="edit" initial={initial} classOptions={NO_CLASS_OPTIONS} existingCodes={(rows??[]).map(r=>r.sigla??"")}
      existingNames={(rows??[]).map(r=>r.nome)} existingDisciplines={(rows??[]).map(r=>({id:r.id,catalogId:r.disciplina_id,nome:r.nome,codigo:r.sigla,grupo_opcao_turma:r.grupo_opcao_turma}))}
      avaliacaoModelos={initial.modelo_excecao_id?[{id:initial.modelo_excecao_id,nome:"Modelo actual"}]:[]}
      onSave={save} onClose={()=>{setEditing(null);setError("");}}/>
  </div>;
  return <div className="space-y-2">
    <button type="button" className="rounded-xl border border-border px-3 py-2" onClick={onClose}>Voltar ao currículo</button>
    {error?<><p role="alert">{error}</p><button type="button" onClick={()=>setRevision(n=>n+1)}>Tentar novamente</button></>:!rows?<p role="status">A carregar disciplinas da classe…</p>:rows.length===0?<p>O rascunho não contém disciplinas. É necessário rever a instalação curricular.</p>:rows.map(row=><div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
      <div><p className="font-medium">{row.nome}</p><p className="text-xs text-muted-foreground">{row.status_completude==="completo"?"Configurada":"Configuração por rever"}</p></div>
      <button type="button" className="rounded-xl border border-border px-3 py-2" onClick={()=>setEditing(row)}>Editar disciplina</button>
    </div>)}
  </div>;
}
