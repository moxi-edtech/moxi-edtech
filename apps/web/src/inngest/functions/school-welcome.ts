import { inngest } from "../client";
import { createClient } from "@supabase/supabase-js";
import { sendMail } from "@/lib/mailer";

const escape = (value: string) => value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
type Job = { id: string; lease: string; key: string; recipient: string; school_name: string; first_attempt_at: string };

export const schoolWelcomeWorker = inngest.createFunction(
  { id: "school-welcome-email", name: "Envio de boas-vindas das escolas", concurrency: 1, triggers: [{ cron: "*/15 * * * *" }] },
  async ({ step }) => step.run("dispatch-school-welcome", async () => {
    const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    if(!url||!key) throw new Error("WELCOME_WORKER_CONFIG");
    const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error}=await admin.rpc("school_welcome_claim",{p_limit:10});
    if(error) throw new Error("WELCOME_CLAIM_FAILED");
    let accepted=0, failed=0;
    for(const job of (data??[]) as Job[]){
      // Stable body and key for every retry; no tokens or passwords in the queue.
      const link="https://app.klasse.ao/forgot-password";
      const text="Bem-vindo ao KLASSE. A conta de administrador de "+job.school_name+" está preparada. Para definir a sua senha, abra "+link+" e informe o endereço de e-mail desta mensagem. Receberá um link pessoal de recuperação. Depois, aceda a https://auth.klasse.ao/login.";
      const html='<div style="font-family:Arial,sans-serif;line-height:1.6;color:#020617"><h2 style="color:#1F6B3B">Bem-vindo ao KLASSE</h2><p>A conta de administrador de <strong>'+escape(job.school_name)+'</strong> está preparada.</p><p>Defina a sua senha através da recuperação de acesso. Informe o endereço de e-mail desta mensagem e siga o link que receber.</p><p><a style="background:#E3B23C;color:#020617;padding:12px 20px;border-radius:12px;display:inline-block" href="'+link+'">Definir a minha senha</a></p><p>Depois, <a href="https://auth.klasse.ao/login">entre no KLASSE</a>.</p></div>';
      // A job delayed beyond the provider's deduplication window must not send.
      const safe=Number.isFinite(Date.parse(job.first_attempt_at))&&Date.now()-Date.parse(job.first_attempt_at)<23*3600000;
      const result=safe?await sendMail({to:job.recipient,subject:"KLASSE · Bem-vindo à sua escola",text,html,idempotencyKey:job.key}):null;
      const ok=result?.ok===true;
      const persisted=await admin.rpc("school_welcome_finish",{p_event:job.id,p_lease:job.lease,p_accepted:ok,p_provider_id:result?.ok?result.id??null:null});
      if(persisted.error) throw new Error("WELCOME_PERSIST_FAILED");
      if(persisted.data===true){if(ok)accepted++;else failed++;}
    }
    return {accepted,failed};
  })
);
