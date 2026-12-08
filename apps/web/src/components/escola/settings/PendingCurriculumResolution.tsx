"use client";
import {useRef,useState} from "react";
import PendingCurriculumDraft from "./PendingCurriculumDraft";
import {publishCurriculum} from "@/lib/academico/curriculum-publication-client";
import type {SetupCurriculumTarget,SetupResolutionSnapshot} from "@/lib/setupStateContract";

export default function PendingCurriculumResolution({escolaId,snapshot,onSaved}:{escolaId:string;snapshot?:SetupResolutionSnapshot;onSaved:()=>void}){
  const [reviewing,setReviewing]=useState<SetupCurriculumTarget|null>(null);
  const [selected,setSelected]=useState<string|null>(null);
  const [installing,setInstalling]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const request=useRef<{key:string;token:string}|null>(null);
  const saving=useRef(false);
  if(!snapshot?.active||!snapshot.session_id||!Array.isArray(snapshot.curricula))
    return <p role="alert">Não foi possível identificar os currículos em falta. Actualize o estado da escola.</p>;
  const targets=snapshot.curricula;
  if(reviewing)return <PendingCurriculumDraft escolaId={escolaId} yearId={snapshot.session_id} target={reviewing} onClose={()=>setReviewing(null)} />;
  async function install(t:SetupCurriculumTarget,key:string){
    if(!snapshot?.session_id||!t.curso_id||!t.classe_id||!t.preset_key||t.draft_version||saving.current)return;
    if(request.current?.key!==key+":install")request.current={key:key+":install",token:crypto.randomUUID()};
    saving.current=true;setBusy(true);setError("");
    try{
      const res=await fetch(`/api/escola/${escolaId}/admin/curriculo/install-preset`,{
        method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":request.current.token},
        body:JSON.stringify({presetKey:t.preset_key,ano_letivo_id:snapshot.session_id,
          contextualClass:{cursoId:t.curso_id,classeId:t.classe_id},options:{autoPublish:false,generateTurmas:false}}),
      });
      const json=await res.json().catch(()=>null);
      if(!res.ok||json?.ok!==true||json.applied?.classe_id!==t.classe_id)throw new Error(json?.error??"Não foi possível preparar o currículo.");
      onSaved();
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
      const key=String(t.curso_id)+":"+String(t.classe_id);
      return <article key={key} className="space-y-3 rounded-xl border border-border bg-card p-4">
        <p className="font-semibold">{t.curso_nome??"Curso por associar"} · {t.classe_nome??"Classe por associar"}</p>
        <p className="text-muted-foreground">{t.turmas_count} turma(s) · {t.draft_version?"Currículo por publicar":"Currículo por configurar"}</p>
        {installing===key?<><p>Preparar o currículo base apenas desta classe? As turmas, matrículas e os currículos existentes não serão alterados.</p>{error&&<div className="space-y-2"><p role="alert" className="text-red-600">{error}</p><button type="button" disabled={busy} onClick={onSaved} className="rounded-xl border border-border px-3 py-2">Actualizar pendências</button></div>}<div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={()=>setInstalling(null)} className="rounded-xl border border-border px-3 py-2">Cancelar</button><button type="button" disabled={busy} onClick={()=>void install(t,key)} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900 disabled:opacity-50">{busy?"A preparar…":"Confirmar instalação"}</button></div></>:selected===key?<><p>Publicar a versão {t.draft_version} desta classe e sincronizar as disciplinas sem reconstruir turmas?</p>
        {error&&<p role="alert" className="text-red-600">{error}</p>}
        <div className="flex flex-wrap gap-2"><button disabled={busy} type="button" onClick={()=>setSelected(null)} className="rounded-xl border border-border px-3 py-2">Cancelar</button><button disabled={busy} type="button" onClick={()=>void publish(t,key)} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900 disabled:opacity-50">{busy?"A publicar…":"Confirmar publicação"}</button></div></>:<div className="flex flex-wrap gap-2">
        {t.curso_id&&t.classe_id&&(t.draft_version?<button type="button" className="rounded-xl border border-border px-3 py-2 font-medium" disabled={busy||!!selected||!!installing} onClick={()=>setReviewing(t)}>Rever disciplinas</button>:t.preset_key?<button type="button" disabled={busy||!!selected||!!installing} onClick={()=>{setError("");setInstalling(key);}} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900 disabled:opacity-50">Instalar currículo base</button>:<p className="text-muted-foreground">Modelo curricular por conciliar. Solicite a revisão do curso.</p>)}
        {t.draft_version&&t.curso_id&&t.classe_id&&<button type="button" disabled={busy||!!selected||!!installing} onClick={()=>{setError("");setSelected(key);}} className="rounded-xl bg-klasse-gold px-3 py-2 font-semibold text-klasse-gold-900">Publicar currículo</button>}
        </div>}
      </article>;
    })}
  </section>;
}
