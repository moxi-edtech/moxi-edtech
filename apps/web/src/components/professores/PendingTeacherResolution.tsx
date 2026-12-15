"use client";
import {useEffect,useState,type MutableRefObject} from "react";
import {UserPlus,UserCheck,Copy} from "lucide-react";
import TeacherAssignmentProposals from "./TeacherAssignmentProposals";
import TeacherLinkRepair from "./TeacherLinkRepair";
import TeacherRegistrationForm,{type CreatedTeacherCredentials} from "./TeacherRegistrationForm";
import {loadTeacherRegistrationCatalogue} from "@/lib/professores/teacher-registration-catalogue";
import TurmaAtribuirProfessoresModal from "@/components/secretaria/TurmaAtribuirProfessoresModal";
import type {SetupResolutionSnapshot,SetupTeacherSnapshot} from "@/lib/setupStateContract";

const primary="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-klasse-gold px-4 py-2 text-sm font-semibold text-klasse-gold-900 transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50";
const secondary="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-klasse-gold/30 motion-reduce:transition-none disabled:opacity-50";
const labels:Record<string,string>={
 teachers_without_professor:"Registos docentes sem vínculo académico",
 professores_without_teacher:"Professores sem cadastro docente completo",
 teacher_skills_escola_mismatch:"Disciplinas associadas a outra escola",
 alocacoes_without_teacher:"Atribuições sem vínculo docente",
 alocacoes_without_skill:"Atribuições sem disciplina associada ao professor",
};
export default function PendingTeacherResolution({escolaId,snapshot,code,onSaved,closeGuardRef}:{escolaId:string;snapshot?:SetupResolutionSnapshot;code?:string;onSaved:()=>void;closeGuardRef?:MutableRefObject<(()=>boolean)|null>}){
 const data=snapshot?.teachers;
 const [register,setRegister]=useState(code==="TEAM_TEACHERS_MISSING");
 const [catalogue,setCatalogue]=useState<{id:string;nome:string}[]|null>(null);
 const [error,setError]=useState("");
 const [retry,setRetry]=useState(0);
 const [selected,setSelected]=useState<SetupTeacherSnapshot["classes"][number]|null>(null);
 const [created,setCreated]=useState<{creds:CreatedTeacherCredentials|null;delivered:boolean}|null>(null);
 const [copied,setCopied]=useState(false);
 const [repair,setRepair]=useState(false);
 const [proposal,setProposal]=useState<SetupTeacherSnapshot["classes"][number]|null>(null);
 useEffect(()=>{
  if(!register||created)return;
  const controller=new AbortController();setError("");setCatalogue(null);
  void loadTeacherRegistrationCatalogue(escolaId,controller.signal).then(rows=>{if(!controller.signal.aborted)setCatalogue(rows);}).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Não foi possível carregar as disciplinas.");});
  return ()=>controller.abort();
 },[escolaId,register,retry,created]);
 if(repair&&snapshot?.session_id)return <TeacherLinkRepair escolaId={escolaId} yearId={snapshot.session_id} onSaved={onSaved}/>;
 if(created)return <section className="space-y-3 text-sm">
  <p className="font-semibold text-klasse-green">Professor registado.</p>
  <p>{created.delivered?"O envio por e-mail foi aceite. A entrega não está confirmada.":"Não foi possível confirmar o envio das credenciais."}</p>
  {created.creds&&!created.delivered&&<><p>{created.creds.email}</p><p className="font-mono">{created.creds.senha}</p><button className={secondary} type="button" onClick={()=>void navigator.clipboard.writeText(`Email: ${created.creds?.email}\nSenha temporária: ${created.creds?.senha}`).then(()=>setCopied(true)).catch(()=>setError("Não foi possível copiar."))}><Copy size={16} className="inline mr-2"/>{copied?"Copiado":"Copiar credenciais"}</button></>}
  {error&&<p role="alert">{error}</p>}<button type="button" className={primary} onClick={onSaved}>Concluir</button>
 </section>;
 if(register)return <section className="space-y-3"><button type="button" className={secondary} onClick={()=>setRegister(false)}>Voltar aos professores</button>
  {error?<div role="alert" className="space-y-2 text-sm"><p>{error}</p><button type="button" className={secondary} onClick={()=>setRetry(n=>n+1)}>Tentar novamente</button></div>:catalogue===null?<p role="status">A carregar disciplinas…</p>:<TeacherRegistrationForm escolaId={escolaId} disciplinasCatalogo={catalogue} onCreated={(creds,delivered)=>setCreated({creds,delivered})}/>}
 </section>;
 if(proposal&&snapshot?.session_id)return <section className="space-y-3"><TeacherAssignmentProposals escolaId={escolaId} yearId={snapshot.session_id} turma={proposal} onSaved={onSaved} closeGuardRef={closeGuardRef}/></section>;
 if(selected)return <TurmaAtribuirProfessoresModal embedded escolaId={escolaId} turma={selected} isOpen onClose={onSaved}/>;
 if(!data||!snapshot?.active)return <div className="space-y-2 text-sm"><p role="alert">Não foi possível confirmar as pendências docentes do ano lectivo.</p><button type="button" className={secondary} onClick={onSaved}>Actualizar pendências</button></div>;
 return <section className="space-y-4 text-sm">
  <div className="flex flex-wrap justify-between gap-3"><p className="font-medium">{data.registered} professor(es) registado(s)</p><button type="button" className={primary} onClick={()=>setRegister(true)}><UserPlus size={16}/> Registar professor</button></div>
  {!!data.checks.length&&<section className="space-y-2 rounded-xl border border-border p-3"><h3 className="font-semibold">Vínculos por rever</h3>{data.checks.map(check=><p key={check.key}>{labels[check.key]??"Vínculo docente por verificar"} · {check.count}</p>)}<p className="text-muted-foreground">Não são corrigidos substituindo professores automaticamente. Os vínculos precisam de ser confirmados antes de alterar atribuições.</p></section>}
  {snapshot.session_id&&<button type="button" className={secondary} onClick={()=>setRepair(true)}>Rever vínculos existentes</button>}
  <h3 className="font-semibold">Turmas com disciplinas por atribuir</h3>
  {data.classes.length===0&&<p>Nenhuma turma com atribuições pendentes.</p>}
  {data.classes.map(t=><article key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"><div><p className="font-semibold">{t.nome??"Turma"}</p>{t.missing>0&&<p>{t.missing} disciplina(s) sem professor</p>}{!!t.mirrors&&<p>{t.mirrors} vínculo(s) incompleto(s)</p>}{t.conflicts>0&&<p className="text-muted-foreground">{t.conflicts} vínculo(s) divergente(s)</p>}</div>{t.conflicts===0&&t.missing>0&&<div className="flex flex-wrap gap-2">{snapshot.session_id&&<button type="button" className={primary} disabled={!data.registered} onClick={()=>setProposal(t)}>Gerar propostas</button>}<button type="button" className={primary} disabled={!data.registered} onClick={()=>setSelected(t)}><UserCheck size={16}/> Atribuir professores</button></div>}</article>)}
 </section>;
}
