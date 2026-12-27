"use client";
import {useEffect,useState} from "react";
type Kind="academic"|"collections";
type Pref={available:boolean;enabled:boolean;verified:boolean};
const labels:Record<Kind,string>={academic:"Fecho das avaliações",collections:"Cobranças pendentes"};
export default function DirectorWhatsappPreference({schoolId}:{schoolId:string}){
 const [prefs,setPrefs]=useState<Partial<Record<Kind,Pref>>>({}),[busy,setBusy]=useState<Kind|null>(null),[error,setError]=useState("");
 const endpoint="/api/director/whatsapp-preferences?escola_id="+encodeURIComponent(schoolId);
 useEffect(()=>{let active=true;
  Promise.all((["academic","collections"] as const).map(async kind=>{
   try{const r=await fetch(endpoint+"&kind="+kind,{cache:"no-store"});const d=await r.json();return [kind,r.ok&&d.ok?d:null] as const;}catch{return [kind,null] as const;}
  })).then(rows=>{if(active)setPrefs(Object.fromEntries(rows.filter(([,v])=>v)))});
  return()=>{active=false};
 },[endpoint]);
 async function change(kind:Kind,enabled:boolean){
  setBusy(kind);setError("");
  try{const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind,enabled})});
   const d=await r.json();if(!r.ok||!d.ok||d.enabled!==enabled)throw Error("unavailable");setPrefs(old=>({...old,[kind]:d}));
  }catch{setError("Não foi possível guardar. Tente novamente.");}finally{setBusy(null)}
 }
 const visible=(["academic","collections"] as const).filter(k=>prefs[k]?.available||prefs[k]?.enabled);
 if(!visible.length)return null;
 return <section className="border-t border-border px-2 py-2 space-y-2">
   <p className="text-sm font-semibold">Avisos pelo WhatsApp</p>
   <p className="text-xs text-muted-foreground">Receba avisos do número oficial do KLASSE. Pode desligá-los quando quiser.</p>
   {visible.map(kind=>{const pref=prefs[kind]!;return <div key={kind} className="space-y-1">
     <button type="button" role="switch" aria-checked={pref.enabled} disabled={busy!==null||(!pref.enabled&&(!pref.available||!pref.verified))} onClick={()=>change(kind,!pref.enabled)}
       className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-1 text-left text-sm disabled:opacity-50">
       <span>{labels[kind]}</span><span className={pref.enabled?"text-emerald-700 font-semibold":"text-muted-foreground"}>{pref.enabled?"Activo":"Inactivo"}</span>
     </button>
     {!pref.verified&&!pref.enabled&&<p className="text-xs text-muted-foreground">Verifique o número da sua conta para activar.</p>}
   </div>})}
   {error&&<p role="alert" className="text-xs text-red-600">{error}</p>}
 </section>;
}
