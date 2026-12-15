"use client";
import {useLayoutEffect,useRef,useState,type MutableRefObject} from "react";
import PendingCurriculumDraft from "./PendingCurriculumDraft";
import {invalidateSetupStateCache} from "@/lib/setupStateClient";
import {publishCurriculum,reviewCurriculumPublication} from "@/lib/academico/curriculum-publication-client";
import {useConfirm} from "@/components/feedback/FeedbackSystem";
import type {SetupCurriculumTarget,SetupResolutionSnapshot} from "@/lib/setupStateContract";

export default function PendingCurriculumResolution({escolaId,snapshot,onSaved,closeGuardRef}:{escolaId:string;snapshot?:SetupResolutionSnapshot;onSaved:()=>void;closeGuardRef?:MutableRefObject<(()=>boolean)|null>}){
  const confirm=useConfirm();
  const [reviewing,setReviewing]=useState<SetupCurriculumTarget|null>(null);
  const [selected,setSelected]=useState<string|null>(null);
  const [installing,setInstalling]=useState<string|null>(null);
  const [prepared,setPrepared]=useState<Record<string,number>>({});
  const [models,setModels]=useState<{id:string;name:string;category:string}[]|null>(null);
  const [model,setModel]=useState("");
  const [busy,setBusy]=useState(false);
  const [batchSummary,setBatchSummary]=useState("");
  const [batchReview,setBatchReview]=useState<Record<string,string>>({});
  const [batchPublished,setBatchPublished]=useState<string[]>([]);
  const [error,setError]=useState("");
  const request=useRef<{key:string;token:string}|null>(null);
  const saving=useRef(false);
  useLayoutEffect(()=>{if(!closeGuardRef)return;const guard=()=>saving.current;closeGuardRef.current=guard;return()=>{if(closeGuardRef.current===guard)closeGuardRef.current=null;};},[closeGuardRef]);
  if(!snapshot?.active||!snapshot.session_id||!Array.isArray(snapshot.curricula))
    return <p role="alert">Não foi possível identificar os currículos em falta. Actualize o estado da escola.</p>;
  const targets=snapshot.curricula.filter(t=>!batchPublished.includes(snapshot.session_id+":"+String(t.curso_id)+":"+String(t.classe_id))).map(t=>({...t,draft_version:t.draft_version??prepared[snapshot.session_id+":"+String(t.curso_id)+":"+String(t.classe_id)]}));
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
      const body={cursoId:t.curso_id,classeId:t.classe_id,anoLetivoId:snapshot.session_id,version:t.draft_version,bulk:false,rebuildTurmas:false,autoGenerateTurmas:false,syncMode:"additive",confirmNoRebuildWithExistingTurmas:true};
      const expectedImpactDigest=await reviewCurriculumPublication(escolaId,body,confirm);if(!expectedImpactDigest)return;
      const {res,json}=await publishCurriculum(escolaId,{...body,expectedImpactDigest},request.current.token);
      if(!res.ok||!json?.ok)throw new Error(json?.error??"Não foi possível publicar.");
      onSaved();
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível publicar.");}
    finally{saving.current=false;setBusy(false);}
  }
  const missing=targets.filter(t=>t.curso_id&&t.classe_id&&!t.draft_version&&!batchReview[snapshot.session_id+":"+t.curso_id+":"+t.classe_id]);
  async function prepareBatch(){
    if(!snapshot?.session_id||saving.current||!missing.length)return;
    saving.current=true;setBusy(true);setError("");setBatchSummary("");
    const scopes=missing.slice(0,20).map(t=>({cursoId:t.curso_id!,classeId:t.classe_id!}));
    try{
      const res=await fetch(`/api/escolas/${encodeURIComponent(escolaId)}/disciplinas/self-service`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"prepare-missing",anoLetivoId:snapshot.session_id,scopes})});
      const json=await res.json().catch(()=>null);
      if(!res.ok||!json?.ok||json.anoLetivoId!==snapshot.session_id||!Array.isArray(json.items))throw new Error(json?.error??"Não foi possível confirmar a preparação.");
      const versions:Record<string,number>={},review:Record<string,string>={},published:string[]=[];
      for(const item of json.items){
        const key=snapshot.session_id+":"+item.cursoId+":"+item.classeId;
        if(item.status==="prepared"||item.status==="existing")versions[key]=item.version;
        else if(item.status==="published")published.push(key);
        else if(item.status==="review")review[key]=item.code==="CURRICULO_MODELO_NECESSARIO"?"Seleccione o modelo curricular.":"Reveja as disciplinas desta classe.";
      }
      setPrepared(old=>({...old,...versions}));setBatchReview(old=>({...old,...review}));setBatchPublished(old=>[...old,...published]);
      setBatchSummary(`${Object.keys(versions).length} currículo(s) preparado(s) para revisão. ${Object.keys(review).length} classe(s) necessitam de informação. ${published.length} já publicada(s).`);
      invalidateSetupStateCache(escolaId);
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível preparar os currículos.");invalidateSetupStateCache(escolaId);}
    finally{saving.current=false;setBusy(false);}
  }
  return <section className="space-y-3 text-sm">
    {missing.length>0&&<div className="space-y-2 rounded-xl border border-border p-3">
      <p className="font-semibold">Preparação automática</p><p className="text-muted-foreground">Reutilize as matrizes e modelos associados às classes. Os currículos ficam por publicar.</p>
      <button type="button" disabled={busy||!!installing||!!selected} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50" onClick={()=>void prepareBatch()}>{busy?"A preparar…":`Preparar ${Math.min(missing.length,20)} currículo(s)`}</button>
    </div>}
    {batchSummary&&<p role="status">{batchSummary}</p>}
    {error&&!selected&&!installing&&<p role="alert" className="text-destructive">{error}</p>}
    {targets.length===0&&<p>Não existem classes com turmas sem currículo publicado. Reveja a estrutura académica se ainda estiver em preparação.</p>}
    {targets.map(t=>{
      const key=snapshot.session_id+":"+String(t.curso_id)+":"+String(t.classe_id);
      return <article key={key} className="space-y-3 rounded-xl border border-border bg-card p-4">
        <p className="font-semibold">{t.curso_nome??"Curso por associar"} · {t.classe_nome??"Classe por associar"}</p>
        <p className="text-muted-foreground">{t.turmas_count} turma(s) · {t.draft_version?"Currículo por publicar":"Currículo por configurar"}</p>
        {batchReview[key]&&!t.draft_version&&<p className="text-muted-foreground">{batchReview[key]}</p>}
        {installing===key?<>{busy&&<p role="status">A preparar as disciplinas desta classe…</p>}{models&&<label className="block space-y-1 font-medium">Modelo curricular<select className="min-h-11 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-klasse-gold focus:outline-none focus:ring-4 focus:ring-klasse-gold/20" value={model} disabled={busy} onChange={e=>setModel(e.target.value)}><option value="">Seleccione o modelo</option>{models.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>{models.length===0&&<span className="block text-muted-foreground">Não há modelos comuns disponíveis para esta classe.</span>}</label>}{error&&<div className="space-y-2"><p role="alert" className="text-red-600">{error}</p><button type="button" disabled={busy} onClick={onSaved} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none">Actualizar pendências</button></div>}<div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={()=>{setInstalling(null);setModels(null);setModel("");}} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none">Cancelar</button><button type="button" disabled={busy||(models!==null&&!model)} onClick={()=>void install(t,key,model||undefined)} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50">{busy?"A preparar…":"Preparar currículo"}</button></div></>:selected===key?<><p>Publicar o currículo desta classe e sincronizar as disciplinas sem reconstruir turmas?</p>
        {error&&<p role="alert" className="text-red-600">{error}</p>}
        <div className="flex flex-wrap gap-2"><button disabled={busy} type="button" onClick={()=>setSelected(null)} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none">Cancelar</button><button disabled={busy} type="button" onClick={()=>void publish(t,key)} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50">{busy?"A publicar…":"Confirmar publicação"}</button></div></>:<div className="flex flex-wrap gap-2">
        {t.curso_id&&t.classe_id&&(t.draft_version?<button type="button" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50" disabled={busy||!!selected||!!installing} onClick={()=>setReviewing(t)}>Rever disciplinas</button>:<button type="button" disabled={busy||!!selected||!!installing} onClick={()=>{setError("");setModels(null);setModel("");setInstalling(key);void install(t,key);}} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50">Preparar currículo</button>)}
        {t.draft_version&&t.curso_id&&t.classe_id&&<button type="button" disabled={busy||!!selected||!!installing} onClick={()=>{setError("");setSelected(key);}} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none">Publicar currículo</button>}
        </div>}
      </article>;
    })}
  </section>;
}
