"use client";
import {useRef,useState} from "react";
import PendingCurriculumDraft from "./PendingCurriculumDraft";
import {invalidateSetupStateCache} from "@/lib/setupStateClient";
import {publishCurriculum} from "@/lib/academico/curriculum-publication-client";
import type {SetupCurriculumTarget,SetupResolutionSnapshot} from "@/lib/setupStateContract";

export default function PendingCurriculumResolution({escolaId,snapshot,onSaved}:{escolaId:string;snapshot?:SetupResolutionSnapshot;onSaved:()=>void}){
  const [reviewing,setReviewing]=useState<SetupCurriculumTarget|null>(null);
  const [selected,setSelected]=useState<string|null>(null);
  const [installing,setInstalling]=useState<string|null>(null);
  const [prepared,setPrepared]=useState<Record<string,number>>({});
  const [models,setModels]=useState<{id:string;name:string;category:string}[]|null>(null);
  const [model,setModel]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const request=useRef<{key:string;token:string}|null>(null);
  const saving=useRef(false);
  if(!snapshot?.active||!snapshot.session_id||!Array.isArray(snapshot.curricula))
    return <p role="alert">Não foi possível identificar os currículos em falta. Actualize o estado da escola.</p>;
  const targets=snapshot.curricula.map(t=>({...t,draft_version:t.draft_version??prepared[snapshot.session_id+":"+String(t.curso_id)+":"+String(t.classe_id)]}));
  if(reviewing)return <PendingCurriculumDraft escolaId={escolaId} yearId={snapshot.session_id} target={reviewing} onClose={()=>setReviewing(null)} />;
  async function install(t:SetupCurriculumTarget,key:string,choice?:string){
    if(!snapshot?.session_id||!t.curso_id||!t.classe_id||t.draft_version||saving.current)return;
    if(request.current?.key!==key+":install")request.current={key:key+":install",token:crypto.randomUUID()};
    saving.current=true;setBusy(true);setError("");
    try{
      const res=await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/disciplinas/self-service`,{
        method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":request.current.token},
        body:JSON.stringify({action:"prepare",anoLetivoId:snapshot.session_id,scope:{cursoId:t.curso_id,classeId:t.classe_id},...(choice?{model:choice}:{})}),
      });
      const json=await res.json().catch(()=>null);
      if(json?.code==="CURRICULO_MODELO_NECESSARIO"&&!choice){
        const params=new URLSearchParams({year:snapshot.session_id,modelClass:t.classe_id,modelCourse:t.curso_id});
        const list=await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/disciplinas/self-service?${params}`,{cache:"no-store"});
        const options=await list.json();
        if(!list.ok||!Array.isArray(options.models))throw new Error(options.error??"Não foi possível carregar os modelos.");
        setModels(options.models);setModel("");return;
      }
      if(!res.ok||json?.ok!==true||json.data?.anoLetivoId!==snapshot.session_id||!Number.isInteger(json.data?.version)||json.data.version<1)throw new Error(json?.error??"Não foi possível preparar o currículo.");
      invalidateSetupStateCache(escolaId);
      setPrepared(old=>({...old,[key]:json.data.version}));
      setInstalling(null);setModels(null);setModel("");setReviewing({...t,draft_version:json.data.version});
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível preparar o currículo.");}
    finally{saving.current=false;setBusy(false);}
  }
  async function publish(t:SetupCurriculumTarget,key:string){
    if(!snapshot?.session_id||!t.curso_id||!t.classe_id||!t.draft_version||saving.current)return;
    if(request.current?.key!==key)request.current={key,token:crypto.randomUUID()};
    saving.current=true;setBusy(true);setError("");
    try{
      const {res,json}=await publishCurriculum(escolaId,{cursoId:t.curso_id,classeId:t.classe_id,anoLetivoId:snapshot.session_id,version:t.draft_version,bulk:false,rebuildTurmas:false,autoGenerateTurmas:false,syncMode:"additive",confirmNoRebuildWithExistingTurmas:true},request.current.token);
      if(!res.ok||!json?.ok)throw new Error(json?.error??"Não foi possível publicar.");
      onSaved();
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível publicar.");}
    finally{saving.current=false;setBusy(false);}
  }
  return <section className="space-y-3 text-sm">
    {targets.length===0&&<p>Não existem ofertas com turmas sem currículo publicado. Reveja a estrutura académica se ainda estiver em preparação.</p>}
    {targets.map(t=>{
      const key=snapshot.session_id+":"+String(t.curso_id)+":"+String(t.classe_id);
      return <article key={key} className="space-y-3 rounded-xl border border-border bg-card p-4">
        <p className="font-semibold">{t.curso_nome??"Curso por associar"} · {t.classe_nome??"Classe por associar"}</p>
        <p className="text-muted-foreground">{t.turmas_count} turma(s) · {t.draft_version?"Currículo por publicar":"Currículo por configurar"}</p>
        {installing===key?<>{busy&&<p role="status">A preparar as disciplinas desta classe…</p>}{models&&<label className="block space-y-1 font-medium">Modelo curricular<select className="w-full rounded-xl border border-border bg-card p-2" value={model} disabled={busy} onChange={e=>setModel(e.target.value)}><option value="">Seleccione o modelo</option>{models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>{models.length===0&&<span className="block text-muted-foreground">Não há modelos comuns disponíveis para esta classe.</span>}</label>}{error&&<div className="space-y-2"><p role="alert" className="text-red-600">{error}</p><button type="button" disabled={busy} onClick={onSaved} className="rounded-xl border border-border px-3 py-2">Actualizar pendências</button></div>}<div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={()=>{setInstalling(null);setModels(null);setModel("");}} className="rounded-xl border border-border px-3 py-2">Cancelar</button><button type="button" disabled={busy||(models!==null&&!model)} onClick={()=>void install(t,key,model||undefined)} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900 disabled:opacity-50">{busy?"A preparar…":"Preparar currículo"}</button></div></>:selected===key?<><p>Publicar o currículo desta classe e sincronizar as disciplinas sem reconstruir turmas?</p>
        {error&&<p role="alert" className="text-red-600">{error}</p>}
        <div className="flex flex-wrap gap-2"><button disabled={busy} type="button" onClick={()=>setSelected(null)} className="rounded-xl border border-border px-3 py-2">Cancelar</button><button disabled={busy} type="button" onClick={()=>void publish(t,key)} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900 disabled:opacity-50">{busy?"A publicar…":"Confirmar publicação"}</button></div></>:<div className="flex flex-wrap gap-2">
        {t.curso_id&&t.classe_id&&(t.draft_version?<button type="button" className="rounded-xl border border-border px-3 py-2 font-medium" disabled={busy||!!selected||!!installing} onClick={()=>setReviewing(t)}>Rever disciplinas</button>:<button type="button" disabled={busy||!!selected||!!installing} onClick={()=>{setError("");setModels(null);setModel("");setInstalling(key);void install(t,key);}} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900 disabled:opacity-50">Preparar currículo</button>)}
        {t.draft_version&&t.curso_id&&t.classe_id&&<button type="button" disabled={busy||!!selected||!!installing} onClick={()=>{setError("");setSelected(key);}} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900">Publicar currículo</button>}
        </div>}
      </article>;
    })}
  </section>;
}
