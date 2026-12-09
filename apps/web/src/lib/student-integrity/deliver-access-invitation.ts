type Student = {
  usuario_auth_id?: string | null;
  profile_id?: string | null;
  codigo_ativacao?: string | null;
  bi_numero?: string | null;
  email?: string | null;
  encarregado_email?: string | null;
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
  createToken: (payload:{escola_id:string;escola_nome:string;exp:number;delivery_id:string}) => string | null;
  sendEmail: (mail:Email) => Promise<{ok:boolean;id?:string|null}>;
  normalizePhone: (phone:string) => string | null;
  sendWhatsapp: (chatId:string,text:string,id:string) => Promise<string>;
  persist: (result:{providerId:string|null;sentAt:string;payload:{delivery_contract:2;codigo?:string|null}}) => Promise<void>;
};
const escape=(value:string)=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");

/** The claimed outbox event owns delivery. Never generate or persist a password. */
export async function deliverStudentAccessInvitation(input:Input,deps:Dependencies) {
  const {notificationId,notificationStatus,escolaId,escolaNome,canal,aluno,now}=input;
  if(notificationStatus==="sent") return;
  const createdAt=Date.parse(input.createdAt);
  if(notificationStatus!=="pending"||!Number.isFinite(createdAt)||createdAt+30*86400000<=now)
    throw new Error("STUDENT_ACCESS_NOTIFICATION_UNAVAILABLE");
  const {login}=await deps.prepare();
  const linked=Boolean(aluno.usuario_auth_id||aluno.profile_id);
  const token=linked?null:deps.createToken({escola_id:escolaId,escola_nome:escolaNome,
    exp:Math.floor(createdAt/1000)+30*86400,delivery_id:notificationId});
  const baseUrl=input.baseUrl.replace(/\/$/,"");
  if(!linked&&(!token||!aluno.codigo_ativacao||!aluno.bi_numero?.trim()))
    throw new Error("STUDENT_ACCESS_ACTIVATION_UNAVAILABLE");
  const link=linked?`${baseUrl}/login`:
    `${baseUrl}/ativar-acesso?${new URLSearchParams({codigo:aluno.codigo_ativacao!,token:token!})}`;
  const message=linked
    ? `KLASSE — ${escolaNome}\nUtilizador: ${login}\nEntre com a sua senha. Se não a souber, contacte a Secretaria.`
    : `KLASSE — ${escolaNome}\nO seu convite de acesso está disponível. Confirme o BI para activar e obter a senha temporária.`;
  const text=`${message}\n${link}`;
  const destino=canal==="whatsapp"?aluno.responsavel_contato?.trim()||aluno.telefone_responsavel?.trim()||aluno.encarregado_telefone?.trim():aluno.email?.trim()||aluno.encarregado_email?.trim();
  if(!destino) throw new Error("STUDENT_ACCESS_CONTACT_MISSING");
  let providerId:string|null;
  if(canal==="email"){
    const sent=await deps.sendEmail({to:destino,subject:"KLASSE · Acesso ao Portal do Aluno",text,
      html:`<p>${escape(message).replace(/\n/g,"<br>")}</p><p><a href="${escape(link)}">Aceder ao Portal do Aluno</a></p>`,
      idempotencyKey:`student-access-delivery:${notificationId}`});
    if(!sent.ok) throw new Error("STUDENT_ACCESS_EMAIL_FAILED");
    providerId=sent.id??null;
  }else{
    const chatId=deps.normalizePhone(destino);
    if(!chatId) throw new Error("STUDENT_ACCESS_CONTACT_INVALID");
    providerId=await deps.sendWhatsapp(chatId,text,notificationId);
  }
  await deps.persist({providerId,sentAt:new Date(now).toISOString(),payload:{delivery_contract:2,...(linked?{}:{codigo:aluno.codigo_ativacao})}});
}
