import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import {GlobalProfileEditor} from "../src/components/identity-admin/GlobalProfileEditor";
import {FeedbackProvider} from "../src/components/feedback/FeedbackSystem";
import {ThemeProvider} from "../src/components/providers/ThemeProvider";
import ThemeToggle from "../src/components/ThemeToggle";
import {Button} from "../src/components/ui/Button";
import {PersonalProfileCommandSchema} from "../src/lib/institutional-access/super-admin-profile";
import type {IdentityMember} from "../src/lib/institutional-access/identity-admin";
import "./fixture.css";
import "../src/app/globals.css";
import "../src/app/theme-print.css";

// Entirely in-memory fictional identities. No real network fallback, no Auth,
// no external delivery, no service credentials, no tenant database.
const id="11111111-1111-4111-8111-111111111111";
const schoolA="22222222-2222-4222-8222-222222222222";
const schoolB="33333333-3333-4333-8333-333333333333";
const memberA="44444444-4444-4444-8444-444444444444";
const memberB="55555555-5555-4555-8555-555555555555";
const at="2026-12-01T12:00:00Z";
const members=[
 {id:memberA,school_id:schoolA,school_name:"Escola de demonstração A",state:"active",legacy_role:"diretor_pedagogico",authority_read:true},
 {id:memberB,school_id:schoolB,school_name:"Escola de demonstração B",state:"active",legacy_role:"professor",authority_read:true},
];
let person:{name:string;phone:string|null}={name:"Utilizadora de demonstração",phone:"923000000"};
let events=[{action:"UPDATE",at}];
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const fixtureFetch:typeof fetch=async(input,init)=>{
 const url=new URL(input instanceof Request?input.url:String(input),location.origin);
 if(url.origin!==location.origin)return json({error:"Rede externa desactivada"},403);
 const method=(init?.method??(input instanceof Request?input.method:"GET")).toUpperCase();
 if(url.pathname==="/api/super-admin/users/list"&&method==="GET"){
  if(url.searchParams.get("profileContext")===id)return json({profile:{version:1,user_id:id,name:person.name,email:"identidade@example.invalid",phone:person.phone,formation_link:false,managed:true,memberships:members,security:{auth_present:true,blocked_until:null,sessions:2}}});
  if(url.searchParams.get("profileHistory")===id)return json({history:{version:1,user_id:id,events}});
  const member=members.find(m=>m.id===url.searchParams.get("authorityMember")&&m.school_id===url.searchParams.get("school"));
  if(member){
   const detail:IdentityMember={id:member.id,user_id:id,name:person.name,state:"active",assignments:[{role:member.legacy_role,scope:member.id===memberA?"school":"teaching",status:"active",until:null,capabilities:member.id===memberA?["academic.summary","curriculum.manage"]:["grades.read"],scope_labels:member.id===memberA?[]:["10.ª A"]}],events:[{action:"assign",at,role:member.legacy_role}]};
   return json({directory:{version:1,school_id:member.school_id,school_name:member.school_name,scope:"all",authoritative:false,members:[detail]}});
  }
 }
 if(url.pathname==="/api/super-admin/users/update"&&method==="POST"){
  let body:unknown;try{body=JSON.parse(String(init?.body??""))}catch{return json({error:"Pedido inválido"},400)}
  const cmd=PersonalProfileCommandSchema.safeParse(body);
  if(!cmd.success||cmd.data.userId!==id)return json({error:"Pedido inválido"},400);
  if(cmd.data.expected.nome!==person.name||cmd.data.expected.telefone!==person.phone)return json({error:"Dados alterados"},409);
  person={name:cmd.data.updates.nome,phone:cmd.data.updates.telefone};
  events=[{action:"UPDATE",at:new Date().toISOString()},...events].slice(0,25);
  return json({ok:true,profile:{user_id:id,nome:person.name,telefone:cmd.data.updates.telefone}});
 }
 if(url.pathname==="/api/super-admin/users/reset-password"&&method==="POST"){
  // Never claim an email was sent: only simulate a deliberate blocked operation.
  return json({error:"Envio desactivado no laboratório visual."},409);
 }
 return json({error:"Operação não disponível na demonstração"},404);
};
window.fetch=fixtureFetch;

function Lab(){
 const [open,setOpen]=useState(false);
 const [name,setName]=useState(person.name);
 return <div className="min-h-screen bg-background text-foreground">
  <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
   <div><h1 className="font-semibold text-klasse-green">KLASSE ID · Laboratório visual</h1><p className="text-xs text-muted-foreground">Dados fictícios · sem autenticação ou escrita reais</p></div>
   <ThemeToggle/>
  </header>
  <main className="mx-auto max-w-5xl space-y-4 p-4">
   <nav className="flex flex-wrap gap-3 text-sm"><a className="font-medium text-klasse-green" href="/institutional-access.html">Perfis institucionais</a><a className="font-medium text-klasse-green" href="/identity-lab.html">Editor global</a></nav>
   <section className="rounded-xl border border-border bg-card p-4">
    <h2 className="text-lg font-semibold text-klasse-green">Utilizadores</h2>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-medium">{name}</p><p className="text-xs text-muted-foreground">2 vínculos institucionais</p></div><Button onClick={()=>setOpen(true)}>Gerir identidade</Button></div>
   </section>
   {open&&<section className="rounded-xl border border-border bg-card p-4"><GlobalProfileEditor key={id} userId={id} name={name} inline onClose={()=>setOpen(false)} onSaved={profile=>setName(profile.nome)}/></section>}
  </main>
 </div>;
}
createRoot(document.getElementById("root")!).render(<ThemeProvider><FeedbackProvider><Lab/></FeedbackProvider></ThemeProvider>);
