"use client";
import {useEffect,useState} from "react";
import {useRouter} from "next/navigation";
import {Plus,Copy,Check} from "lucide-react";
import TeacherProfileAccessActions from "./TeacherProfileAccessActions";
import TeacherRegistrationForm,{type CreatedTeacherCredentials} from "./TeacherRegistrationForm";
import {loadTeacherRegistrationCatalogue} from "@/lib/professores/teacher-registration-catalogue";

export default function PedagogicalTeacherRegistration({schoolId,canRecover=false}:{schoolId:string;canRecover?:boolean}){
 const router=useRouter();
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false);
 const [catalogue,setCatalogue]=useState<{id:string;nome:string}[]|null>(null);
 const [error,setError]=useState(""),[revision,setRevision]=useState(0);
 const [receipt,setReceipt]=useState<{credentials:CreatedTeacherCredentials|null;delivered:boolean;userId:string|null}|null>(null);
 const [copied,setCopied]=useState(false);
 useEffect(()=>{
   if(!open)return;
   const controller=new AbortController();
   setCatalogue(null);setError("");
   loadTeacherRegistrationCatalogue(schoolId,controller.signal).then(rows=>{if(!controller.signal.aborted)setCatalogue(rows);}).catch(()=>{if(!controller.signal.aborted)setError("Não foi possível carregar as disciplinas.");});
   return()=>controller.abort();
 },[schoolId,open,revision]);
 useEffect(()=>{
   if(!receipt?.credentials)return;
   const id=setTimeout(()=>setReceipt(prev=>prev?{...prev,credentials:null}:null),300000);
   return()=>clearTimeout(id);
 },[receipt]);
 return <div className="space-y-3">
   {receipt&&<div role="status" className="rounded-xl border border-border p-3 space-y-2 text-sm">
     <p className="font-semibold text-klasse-green">Professor registado.</p>
     <p>{receipt.delivered?"Envio de e-mail aceite.":"Envio não confirmado. Não repita o cadastro."}</p>
     {receipt.credentials&&<>
       <p className="break-all">E-mail: {receipt.credentials.email}</p>
       <p className="break-all">Senha temporária: <span className="font-mono">{receipt.credentials.senha}</span></p>
       <button type="button" className="inline-flex gap-2 items-center rounded-xl border border-border px-3 py-2" onClick={async()=>{try{await navigator.clipboard.writeText("E-mail: "+receipt.credentials!.email+"\nSenha temporária: "+receipt.credentials!.senha);setCopied(true);}catch{setCopied(false);}}}>{copied?<Check size={16}/>:<Copy size={16}/>} {copied?"Copiado":"Copiar credenciais"}</button>
     </>}
     {!receipt.delivered&&receipt.userId&&canRecover&&<TeacherProfileAccessActions schoolId={schoolId} profileId={receipt.userId} email={receipt.credentials?.email} allowed showReset={false} onBusyChange={setBusy}/>}
     <button type="button" disabled={busy} className="ml-2 text-sm underline" onClick={()=>setReceipt(null)}>Fechar</button>
   </div>}
   {!open?<button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-klasse-gold px-4 text-sm font-semibold text-white hover:brightness-95" onClick={()=>{setOpen(true);setCopied(false);}}><Plus size={16}/>Registar professor</button>:
    <section aria-label="Registar professor" className="rounded-xl border border-border p-4 space-y-3">
      <div className="flex items-center justify-between"><h3 className="font-semibold text-klasse-green">Registar professor</h3><button type="button" className="text-sm underline disabled:opacity-50" disabled={busy} onClick={()=>setOpen(false)}>Cancelar</button></div>
      {error?<p role="alert" className="text-sm">{error} <button type="button" className="underline" onClick={()=>setRevision(v=>v+1)}>Tentar novamente</button></p>:
        catalogue===null?<p role="status" className="text-sm">A carregar disciplinas…</p>:
        <TeacherRegistrationForm escolaId={schoolId} disciplinasCatalogo={catalogue} academicOnly onBusyChange={setBusy} onCreated={(credentials,delivered,userId)=>{setReceipt({credentials,delivered,userId});setOpen(false);router.refresh();}}/>}
    </section>}
 </div>;
}
