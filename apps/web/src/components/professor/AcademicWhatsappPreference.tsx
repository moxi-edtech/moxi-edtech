"use client";
import {useEffect,useState} from "react";
type Preference={available:boolean;enabled:boolean;verified:boolean};
export default function AcademicWhatsappPreference({schoolParam}:{schoolParam:string|null}){
 const endpoint="/api/professor/academic-whatsapp"+(schoolParam?"?escola_id="+encodeURIComponent(schoolParam):"");
 const [pref,setPref]=useState<Preference|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{let active=true;setPref(null);setError("");fetch(endpoint,{cache:"no-store"}).then(r=>r.json()).then(d=>{if(active&&d?.ok)setPref(d)}).catch(()=>{});return()=>{active=false}},[endpoint]);
 async function change(enabled:boolean){setBusy(true);setError("");
  try{const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({enabled})});const d=await r.json();if(!r.ok||!d.ok)throw Error("unavailable");setPref(d)}
  catch{setError("Não foi possível guardar. Tente novamente.");}finally{setBusy(false)}
 }
 if(!pref||(!pref.available&&!pref.enabled))return null;
 return <section className="rounded-xl border border-border bg-card p-5 space-y-3 max-md:p-3 lg:col-span-2">
  <div className="text-sm font-semibold text-foreground">Avisos pelo WhatsApp</div>
  <p className="text-sm text-muted-foreground">Receba do número oficial do KLASSE um lembrete se tiver turmas por concluir perto do prazo. Não enviamos notas de alunos. Pode desligar os avisos quando quiser.</p>
  {!pref.verified&&!pref.enabled&&<p className="text-xs text-muted-foreground">Para activar, é necessário verificar o número associado à sua conta.</p>}
  <button type="button" aria-pressed={pref.enabled} disabled={busy||(!pref.enabled&&(!pref.available||!pref.verified))} onClick={()=>change(!pref.enabled)}
    className="min-h-11 rounded-xl border border-border px-4 py-2 text-sm font-semibold disabled:opacity-50">
    {busy?"A guardar…":pref.enabled?"Desactivar avisos":"Activar avisos"}
  </button>
  {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}
 </section>;
}
