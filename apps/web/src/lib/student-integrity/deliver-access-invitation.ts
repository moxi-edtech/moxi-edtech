import { createHash } from "node:crypto";
type Student = {
  usuario_auth_id?: string | null;
  profile_id?: string | null;
  codigo_ativacao?: string | null;
  id?: string;
  email?: string | null;
  encarregado_email?: string | null;
  nome?: string | null;
  responsavel_nome?: string | null;
  encarregado_nome?: string | null;
  responsavel_contato?: string | null;
  telefone_responsavel?: string | null;
  encarregado_telefone?: string | null;
};
type Input = {
  notificationId: string;
  notificationStatus: string;
  createdAt: string;
  escolaId: string;
  escolaNome: string;
  canal: "email" | "whatsapp";
  aluno: Student;
  baseUrl: string;
  now: number;
};
type Email = {to:string;subject:string;text:string;html:string;idempotencyKey:string};
type Dependencies = {
  prepare: () => Promise<{login:string}>;
  createToken: (payload:{escola_id:string;escola_nome:string;exp:number;delivery_id:string;aluno_id:string;purpose:'student_invitation'},recipient:string) => string | null;
  sendEmail: (mail:Email) => Promise<{ok:boolean;id?:string|null}>;
  normalizePhone: (phone:string) => string | null;
  sendWhatsapp: (chatId:string,text:string,id:string,structured?:{guardianName:string;studentName:string;link:string;login:string}) => Promise<string>;
  persist: (result:{providerId:string|null;sentAt:string;destination:string;payload:{delivery_contract:2;activation_version?:2;token_hash?:string}}) => Promise<void>;
};
const escape=(value:string)=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");

/** The claimed outbox event owns delivery. Never generate or persist a password. */
export async function deliverStudentAccessInvitation(input:Input,deps:Dependencies) {
  const {notificationId,notificationStatus,escolaId,escolaNome,canal,aluno,now}=input;
  if(notificationStatus==="sent") return;
  const createdAt=Date.parse(input.createdAt);
  if(notificationStatus!=="pending"||!Number.isFinite(createdAt)||createdAt+7*86400000<=now)
    throw new Error("STUDENT_ACCESS_NOTIFICATION_UNAVAILABLE");
  const destino=canal==="whatsapp"?aluno.responsavel_contato?.trim()||aluno.telefone_responsavel?.trim()||aluno.encarregado_telefone?.trim():aluno.email?.trim()||aluno.encarregado_email?.trim();
  if(!destino) throw new Error("STUDENT_ACCESS_CONTACT_MISSING");
  const {login}=await deps.prepare();
  const linked=Boolean(aluno.usuario_auth_id||aluno.profile_id);
  const token=linked?null:deps.createToken({escola_id:escolaId,escola_nome:escolaNome,
    exp:Math.floor(createdAt/1000)+7*86400,delivery_id:notificationId,aluno_id:aluno.id??'',purpose:'student_invitation'},destino);
  const tokenHash=token?createHash("sha256").update(token).digest("hex"):null;
  const baseUrl=input.baseUrl.replace(/\/$/,"");
  if(!linked&&(!token||!aluno.id))
    throw new Error("STUDENT_ACCESS_ACTIVATION_UNAVAILABLE");
  const link=linked?`${baseUrl}/login`:
    `${baseUrl}/ativar-acesso#${new URLSearchParams({token:token!})}`;
  const message=linked
    ? `KLASSE — ${escolaNome}\nUtilizador: ${login}\nEntre com a sua senha. Se não a souber, contacte a Secretaria.`
    : `KLASSE — ${escolaNome}\nUtilizador: ${login}\nAbra o convite individual para definir a sua senha. Não partilhe este link.`;
  const text=`${message}\n${link}`;
  let providerId:string|null;
  if(canal==="email"){
    const sent=await deps.sendEmail({to:destino,subject:"KLASSE · Acesso ao Portal do Aluno",text,
      html:`<p>${escape(message).replace(/\n/g,"<br>")}</p><p><a href="${escape(link)}">Aceder ao Portal do Aluno</a></p>`,
      idempotencyKey: tokenHash ? `student-access-delivery:${notificationId}:${tokenHash.slice(0,24)}` : `student-access-delivery:${notificationId}`});
    if(!sent.ok) throw new Error("STUDENT_ACCESS_EMAIL_FAILED");
    providerId=sent.id??null;
  }else{
    const chatId=deps.normalizePhone(destino);
    if(!chatId) throw new Error("STUDENT_ACCESS_CONTACT_INVALID");
    providerId=await deps.sendWhatsapp(chatId,text,tokenHash ? notificationId+"-"+tokenHash.slice(0,24) : notificationId,{
      guardianName:aluno.responsavel_nome?.trim()||aluno.encarregado_nome?.trim()||"encarregado",
      studentName:aluno.nome?.trim()||"",link,login});
  }
  await deps.persist({providerId,sentAt:new Date(now).toISOString(),destination:destino,payload:{delivery_contract:2,...(linked?{}:{activation_version:2,token_hash:tokenHash!})}});
}
