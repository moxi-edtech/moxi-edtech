import { deliverStudentAccessInvitation } from "@/lib/student-integrity/deliver-access-invitation";
import { prepareStudentAccess } from "@/lib/student-integrity/provision-access";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createActivationToken } from "@/lib/activationLink";
import { isWahaEnabled, toWahaMessageId } from "@/lib/server/whatsappUtility";
import { processCommunicationOutbox } from "@/lib/server/communication-outbox";
import { sendMail, buildLifecycleReminderEmail, buildKlasseEmailHtml } from "@/lib/mailer";
import { billingEmailCopy } from "@/lib/billing/subscription-email";
import { registeredPaymentEmail } from "@/lib/financeiro/manual-email";
import { outboxErrorCode } from "@/lib/server/outbox-error";
import { buildOutboxTransition } from "@/lib/server/outbox-transition";
import {
  isAcademicEmailPayload,
  parseAcademicEmailPayload,
} from "@/lib/notificacoes/academic-email-report";
import { renderAcademicEmail } from "@/lib/notificacoes/academic-email-render";
import {
  dispatchSchoolMetaTemplate, resolveActiveTransport,
} from "@/lib/server/school-whatsapp-transport";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type OutboxEvent = {
  id: string;
  escola_id: string;
  event_type: string;
  dedupe_key?: string | null;
  idempotency_key?: string | null;
  payload: Record<string, any> | null;
  status: string;
  attempts: number;
  max_attempts?: number | null;
  next_attempt_at: string;
  created_at: string;
  processed_at: string | null;
  last_error: string | null;
};

type NotificationOutboxRow = {
  id: string;
  escola_id: string;
  aluno_id: string;
  canal: string;
  destino: string | null;
  mensagem: string | null;
  status: string;
  request_id: string;
  transport?: string | null;
  credential_revision?: number | null;
  payload?: Record<string, any> | null;
};

function resolveJobToken(req: Request) {
  return (
    req.headers.get("x-job-token") ||
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "")
  );
}

function isAuthorizedJobRequest(req: Request) {
  const token = resolveJobToken(req);
  const expectedTokens = [process.env.OUTBOX_JOB_TOKEN, process.env.CRON_SECRET]
    .map((value) => String(value || "").trim())
    .filter(Boolean);

  if (token && expectedTokens.includes(token.trim())) return true;
  return false;
}

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

async function markEvent(
  admin: ReturnType<typeof getAdminClient>,
  event: OutboxEvent,
  status: "sent" | "failed",
  lastError?: string | null
) {
  if (!admin) return;
  const { error } = await admin
    .from("outbox_events")
    .update(buildOutboxTransition({
      status,
      attempts: event.attempts ?? 0,
      maxAttempts: event.max_attempts,
      now: new Date(),
      lastError,
    }))
    .eq("id", event.id);

  if (error) throw error;
}

function normalizeWhatsappChatId(rawPhone: string | null | undefined) {
  const digits = String(rawPhone ?? "").replace(/\D/g, "");
  if (!digits) return null;
  const withCountryCode = digits.startsWith("244") ? digits : `244${digits.replace(/^0+/, "")}`;
  if (withCountryCode.length < 11 || withCountryCode.length > 15) return null;
  return `${withCountryCode}@c.us`;
}

function extractWahaMessageId(response: unknown) {
  if (!response || typeof response !== "object") return null;
  const record = response as Record<string, unknown>;
  const id = record.id;
  if (typeof id === "string") return id;
  if (id && typeof id === "object") {
    const idRecord = id as Record<string, unknown>;
    const serialized = idRecord._serialized ?? idRecord.serialized;
    if (typeof serialized === "string") return serialized;
    if (typeof idRecord.id === "string") return idRecord.id;
  }
  const key = record.key;
  if (key && typeof key === "object") {
    const keyRecord = key as Record<string, unknown>;
    if (typeof keyRecord.id === "string") return keyRecord.id;
  }
  return null;
}

async function getConnectedWahaProvider(
  admin: NonNullable<ReturnType<typeof getAdminClient>>,
  escolaId: string
) {
  const { data, error } = await admin
    .from("school_notification_providers")
    .select("session_name,status,daily_limit,is_active_transport")
    .eq("school_id", escolaId)
    .eq("provider_type", "whatsapp_waha")
    .maybeSingle();

  if (error) throw error;
  if (!data?.session_name) throw new Error("WAHA provider sem session_name");
  if (!data.is_active_transport) throw new Error("SCHOOL_WHATSAPP_TRANSPORT_INACTIVE");
  if (data.status !== "connected") throw new Error(`WAHA provider não conectado (${data.status || "sem status"})`);
  return data;
}

async function sendWahaText(sessionName: string, chatId: string, text: string, id: string) {
  const baseUrl = (process.env.WAHA_BASE_URL ?? "").trim().replace(/\/$/, "");
  const apiKey = (process.env.WAHA_API_KEY ?? "").trim();
  if (!baseUrl || !apiKey) throw new Error("WAHA não configurado no servidor");
  const wahaMessageId = toWahaMessageId(id);

  const res = await fetch(`${baseUrl}/api/sendText`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Api-Key": apiKey,
    },
    body: JSON.stringify({
      session: sessionName,
      chatId,
      text,
      id: wahaMessageId,
      linkPreview: false,
    }),
    cache: "no-store",
  });

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "message" in body
        ? String((body as { message?: unknown }).message)
        : `WAHA sendText falhou (${res.status})`;
    throw new Error(message);
  }

  return extractWahaMessageId(body) ?? wahaMessageId;
}

async function processWhatsappNotifications(admin: NonNullable<ReturnType<typeof getAdminClient>>) {
  // Claim atómico com pin de transporte: sem corrida entre workers e sem
  // reclamar escolas sem transporte activo.
  const { data: rows, error } = await (admin as any)
    .rpc("claim_outbox_notificacoes_whatsapp", { p_limit: 25 });
  if (error) throw error;

  const providerCache = new Map<string, Awaited<ReturnType<typeof getConnectedWahaProvider>>>();
  const results: Array<{ id: string; status: string; error?: string }> = [];

  for (const row of (rows || []) as NotificationOutboxRow[]) {
    const chatId = normalizeWhatsappChatId(row.destino);
    const text = String(row.mensagem ?? "").trim();
    const now = new Date().toISOString();
    const release = async (patch: Record<string, unknown>) => {
      await admin.from("outbox_notificacoes").update(patch).eq("id", row.id);
    };

    if (!chatId || !text) {
      const message = !chatId ? "Telefone WhatsApp inválido ou ausente" : "Mensagem WhatsApp vazia";
      await release({ status: "error", error_message: message, processed_at: now });
      results.push({ id: row.id, status: "error", error: message });
      continue;
    }

    try {
      if (row.transport === "whatsapp_meta") {
        const active = await resolveActiveTransport(admin as any, row.escola_id);
        const payload = (row.payload ?? {}) as Record<string, any>;
        const outcome = await dispatchSchoolMetaTemplate(admin as any, {
          schoolId: row.escola_id,
          credentialRevision: row.credential_revision ?? null,
          phone: row.destino,
          templateKey: typeof payload.template_key === "string" ? payload.template_key : null,
          variables: (payload.variables ?? {}) as Record<string, unknown>,
          recipientType: typeof payload.recipient_type === "string" ? payload.recipient_type : "encarregado",
          dailyLimit: active?.dailyLimit ?? 0,
          monthlyLimit: active?.monthlyLimit ?? 0,
        });
        if (outcome.kind === "accepted") {
          await release({
            status: "sent", mensagem_id: outcome.providerMessageId,
            dispatch_outcome: "accepted", error_message: null,
            processed_at: new Date().toISOString(), sent_at: new Date().toISOString(),
          });
          results.push({ id: row.id, status: "sent" });
        } else if (outcome.kind === "uncertain") {
          await release({ dispatch_outcome: "uncertain", error_message: outcome.errorCode });
          results.push({ id: row.id, status: "uncertain", error: outcome.errorCode });
        } else if (outcome.kind === "inactive" || outcome.retryable) {
          await release({ status: "pending", claimed_at: null, error_message: outcome.errorCode });
          results.push({ id: row.id, status: "skipped", error: outcome.errorCode });
        } else {
          await release({
            status: "error", dispatch_outcome: "not_sent",
            error_message: outcome.errorCode, processed_at: new Date().toISOString(),
          });
          results.push({ id: row.id, status: "error", error: outcome.errorCode });
        }
        continue;
      }

      if (!isWahaEnabled()) {
        await release({ status: "pending", claimed_at: null, error_message: "WAHA_DISABLED" });
        results.push({ id: row.id, status: "skipped", error: "WAHA_DISABLED" });
        continue;
      }
      let provider = providerCache.get(row.escola_id);
      if (!provider) {
        provider = await getConnectedWahaProvider(admin, row.escola_id);
        providerCache.set(row.escola_id, provider);
      }
      const messageId = await sendWahaText(provider.session_name, chatId, text, row.id);
      await release({
        status: "sent", mensagem_id: messageId, dispatch_outcome: "accepted",
        error_message: null, processed_at: new Date().toISOString(),
        sent_at: new Date().toISOString(),
      });
      results.push({ id: row.id, status: "sent" });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Transporte desactivado entretanto: devolve à fila, sem trocar.
      const waiting = message.includes("SCHOOL_WHATSAPP_TRANSPORT_INACTIVE");
      await release(waiting
        ? { status: "pending", claimed_at: null, error_message: message }
        : { status: "error", error_message: message, processed_at: new Date().toISOString() });
      results.push({ id: row.id, status: waiting ? "skipped" : "error", error: message });
    }
  }

  return results;
}

async function provisionStudent(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const payload = (event.payload || {}) as Record<string, any>;
  const alunoId = payload.aluno_id as string | undefined;
  const canal = (payload.canal || "whatsapp") as string;
  if (canal !== "whatsapp" && canal !== "email") throw new Error("STUDENT_ACCESS_CHANNEL_INVALID");
  const actorUserId = payload.actor_user_id as string | undefined;
  const idempotencyKey = event.idempotency_key || payload.idempotency_key;

  if (!alunoId) {
    throw new Error("payload missing aluno_id");
  }

  const { data: aluno, error: alunoErr } = await admin
    .from("alunos")
    .select(
      "id, nome, email, encarregado_email, numero_processo, responsavel_nome, encarregado_nome, responsavel_contato, telefone_responsavel, encarregado_telefone, escola_id, profile_id, usuario_auth_id, codigo_ativacao"
    )
    .eq("id", alunoId)
    .maybeSingle();

  if (alunoErr) throw alunoErr;
  if (!aluno) throw new Error("aluno not found");

  const escolaId = aluno.escola_id as string;
  const { data: escola } = await admin
    .from("escolas")
    .select("nome")
    .eq("id", escolaId)
    .maybeSingle();
  const escolaNome = escola?.nome ?? "Escola";
  if (escolaId !== event.escola_id) throw new Error("STUDENT_ACCESS_EVENT_SCOPE_MISMATCH");
  if (payload.delivery_contract === 2) {
    const notificationId = payload.notification_id;
    if (typeof notificationId !== "string" || event.idempotency_key !== `student-access-delivery:${notificationId}`)
      throw new Error("STUDENT_ACCESS_NOTIFICATION_SCOPE_INVALID");
    const { data: notification, error: lookupError } = await admin.from("outbox_notificacoes")
      .select("id,status,payload,created_at")
      .eq("id",notificationId).eq("escola_id",escolaId).eq("aluno_id",aluno.id).eq("canal",canal).maybeSingle();
    if (lookupError || !notification || (notification.payload as any)?.delivery_contract !== 2)
      throw new Error("STUDENT_ACCESS_NOTIFICATION_SCOPE_INVALID");
    await deliverStudentAccessInvitation({
      notificationId,notificationStatus:notification.status,createdAt:notification.created_at,
      escolaId,escolaNome,canal,aluno,baseUrl:process.env.NEXT_PUBLIC_APP_URL || "https://app.klasse.ao",now:Date.now()
    },{
      prepare:()=>prepareStudentAccess(admin,escolaId,aluno.id),
      createToken:createActivationToken,
      sendEmail:sendMail,
      normalizePhone:normalizeWhatsappChatId,
      sendWhatsapp:async(chatId,text,id,structured)=>{
        const active=await resolveActiveTransport(admin as any,escolaId);
        if(!active)throw new Error("SCHOOL_WHATSAPP_TRANSPORT_INACTIVE");
        if(active.transport==="whatsapp_meta"){
          const outcome=await dispatchSchoolMetaTemplate(admin as any,{
            schoolId:escolaId,credentialRevision:active.credentialRevision,
            phone:chatId.replace(/@c\.us$/,""),
            templateKey:"student_access_activation",
            variables:{
              guardianName:structured?.guardianName||"encarregado",
              studentName:structured?.studentName||"",
              activationLink:structured?.link||"",
            },
            recipientType:"encarregado",
            dailyLimit:active.dailyLimit,monthlyLimit:active.monthlyLimit,
          });
          if(outcome.kind==="accepted")return outcome.providerMessageId;
          // Incerto ou recusado: o evento fica para reconciliação/retry do
          // contrato existente, nunca cai para WAHA.
          throw new Error(outcome.errorCode);
        }
        if(!isWahaEnabled())throw new Error("WAHA_DISABLED");
        const provider=await getConnectedWahaProvider(admin,escolaId);
        return sendWahaText(provider.session_name,chatId,text,id);
      },
      persist:async({providerId,sentAt,payload,destination})=>{
        const {data:updated,error:persistError}=await admin.from("outbox_notificacoes").update({
          status:"sent",mensagem_id:providerId,sent_at:sentAt,processed_at:sentAt,error_message:null,payload,destino:destination
        }).eq("id",notificationId).eq("escola_id",escolaId).eq("aluno_id",aluno.id).eq("canal",canal).eq("status","pending").select("id").maybeSingle();
        if(persistError||!updated) throw new Error("STUDENT_ACCESS_NOTIFICATION_PERSIST_FAILED");
      }
    });
    return;
  }
  const {login:loginDisplay}=await prepareStudentAccess(admin,escolaId,aluno.id);
  const telefone = aluno.responsavel_contato || aluno.telefone_responsavel || aluno.encarregado_telefone || null;
  const token = createActivationToken({
    escola_id: escolaId,
    escola_nome: escolaNome,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
  });
  const escolaSlug = escolaNome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "https://portal.klasse.ao").replace(/\/$/, "");
  const activationQuery = new URLSearchParams();
  if (aluno.codigo_ativacao) activationQuery.set("codigo", aluno.codigo_ativacao);
  if (token) activationQuery.set("token", token);
  if (escolaSlug) activationQuery.set("escola", escolaSlug);
  const activationLink = `${baseUrl}/ativar-acesso?${activationQuery.toString()}`;

  const { data: outboxRows,error: notificationError } = await admin
    .from("outbox_notificacoes")
    .select("id, request_id,payload")
    .eq("aluno_id", aluno.id)
    .eq("escola_id", escolaId)
    .eq("canal", canal)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(5);

  if(notificationError)throw notificationError;
  const mensagem = `📚 KLASSE - ${escolaNome}\nAcesso liberado para ${aluno.nome}\nLogin: ${loginDisplay}\nCódigo: ${aluno.codigo_ativacao || ""}\nAtive em: ${activationLink}`;

  for (const row of outboxRows || []) {
    if ((row.payload as any)?.delivery_contract === 2) continue;
    const {error: updateError} = await admin
      .from("outbox_notificacoes")
      .update({
        destino: canal === "whatsapp" ? telefone : aluno.email || aluno.encarregado_email || null,
        mensagem,
        payload: { login: loginDisplay, codigo: aluno.codigo_ativacao, aluno_nome: aluno.nome, canal },
      })
      .eq("id", row.id)
      .eq("escola_id", escolaId)
      .eq("aluno_id", aluno.id)
      .eq("canal", canal)
      .eq("status", "pending");
    if (updateError) throw updateError;
  }

  await admin.from("audit_logs").insert({
    escola_id: escolaId,
    portal: "secretaria",
    acao: "AUTH_PROVISION_USER",
    tabela: "alunos",
    entity: "alunos",
    entity_id: aluno.id,
    actor_id: actorUserId ?? null,
    user_id: actorUserId ?? null,
    details: {
      aluno_id: aluno.id,
      canal,
      idempotency_key: idempotencyKey,
      job_id: event.id,
      attempt: event.attempts,
      provider: "supabase_auth",
    },
  });
}

// Operational receipts are handled by the dedicated PostgreSQL pg_cron worker.
// Do not claim them here: one consumer/locking protocol owns new events.

async function sendExpedienteSummary(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const closeId = event.payload?.close_id;
  const recipientId = event.payload?.recipient_id;
  if(typeof closeId!=="string"||typeof recipientId!=="string")throw new Error("invalid expediente email payload");
  const key="expediente-email:"+closeId+":"+recipientId;
  if(event.idempotency_key!==key||event.dedupe_key!==key)throw new Error("invalid expediente email dedupe");
  const [close, member, profile, config, school] = await Promise.all([
    admin.from("secretaria_expedientes").select("day_key,operation_count,business_count,human_count,system_count").eq("id",closeId).eq("escola_id",event.escola_id).maybeSingle(),
    admin.from("escola_users").select("papel").eq("escola_id",event.escola_id).eq("user_id",recipientId).eq("tenant_type","k12").in("papel",["admin","admin_escola","staff_admin","admin_financeiro","admin_secretaria","admin_secretario","diretor"]).maybeSingle(),
    admin.from("profiles").select("user_id").eq("user_id",recipientId).is("deleted_at",null).limit(1).maybeSingle(),
    admin.from("secretaria_expediente_config").select("email_summary").eq("escola_id",event.escola_id).maybeSingle(),
    admin.from("escolas").select("tenant_type").eq("id",event.escola_id).maybeSingle(),
  ]);
  if([close,member,profile,config,school].some(r=>r.error))throw new Error("expediente email context unavailable");
  if(!close.data||!member.data||!profile.data||!config.data?.email_summary||school.data?.tenant_type!=="k12")return;
  const {data,error}=await admin.auth.admin.getUserById(recipientId);
  if(error)throw new Error("expediente email identity unavailable");
  if(!data.user?.email||!data.user.email_confirmed_at)return;
  const row=close.data;
  const portal= ["admin_financeiro","admin_secretaria","admin_secretario"].includes(member.data.papel)?"operacoes":"admin";
  const link="https://app.klasse.ao/escola/"+encodeURIComponent(event.escola_id)+"/"+portal+"/fecho-diario?date="+encodeURIComponent(row.day_key);
  const text="Expediente de "+row.day_key+" concluído. Registos: "+row.operation_count+" (humanos: "+row.human_count+", automáticos: "+row.system_count+"). Registos de negócio distintos: "+row.business_count+". Consulte: "+link;
  const result=await sendMail({to:data.user.email,subject:"KLASSE · Fecho diário "+row.day_key,text,html:buildKlasseEmailHtml({title:"Fecho diário "+row.day_key,text,action:{label:"Consultar fecho diário",url:link}}),idempotencyKey:key});
  if(!result.ok)throw new Error("expediente email delivery failed");
}

// Registration owns a durable DB reservation. A timed-out GoTrue request is
// recovered using server-owned metadata, never by searching for a matching email.
async function provisionRegisteredStudent(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const getContext = async () => {
    const {data,error}=await (admin as any).rpc("student_integrity_auth_context",{p_event_id:event.id});
    if(error||!data||data.escola_id!==event.escola_id||data.aluno_id!==event.payload?.aluno_id) throw new Error("AUTH_REQUEST_CONTEXT_INVALID");
    return data as {email:string;aluno_id:string;escola_id:string;nome:string;user_id:string|null;bound:boolean};
  };
  let context=await getContext();
  if(!context.user_id){
    const creation=await admin.auth.admin.createUser({
      email:context.email,email_confirm:true,
      user_metadata:{nome:context.nome},
      app_metadata:{student_integrity_event_id:event.id,student_integrity_aluno_id:context.aluno_id},
    });
    // Even a success response is insufficient without DB-side marker verification.
    context=await getContext();
    if(!context.user_id) throw new Error(creation.error?"AUTH_CREATE_PENDING_OR_CONFLICT":"AUTH_MARKER_NOT_VISIBLE");
  }
  const {data,error}=await (admin as any).rpc("student_integrity_auth_bind",{p_event_id:event.id,p_user_id:context.user_id});
  if(error||data?.ok!==true)throw new Error("AUTH_BIND_FAILED");
  const {error:metadataError}=await admin.auth.admin.updateUserById(context.user_id,{
    app_metadata:{student_integrity_event_id:event.id,student_integrity_aluno_id:context.aluno_id,role:"aluno",escola_id:context.escola_id},
  });
  if(metadataError)throw new Error("AUTH_METADATA_SYNC_FAILED");
}

async function sendManualTuitionConfirmation(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const id=event.payload?.pagamento_id, student=event.payload?.aluno_id;
  if(typeof id!=="string"||typeof student!=="string")throw new Error("MANUAL_PAYMENT_CONTEXT_INVALID");
  const {data:payment,error}=await admin.from("pagamentos").select("id,aluno_id,mensalidade_id,status,meta,evidence_url")
    .eq("escola_id",event.escola_id).eq("id",id).eq("aluno_id",student).maybeSingle();
  if(error)throw new Error("MANUAL_PAYMENT_QUERY_FAILED");
  if(!payment||!payment.mensalidade_id||!payment.evidence_url||payment.status!=="settled"||payment.meta?.validacao?.aprovado!==true)return;
  const lot=typeof payment.meta?.lote_id==="string"?payment.meta.lote_id:null;
  if(lot){
    const {data:items,error:lotError}=await admin.from("pagamentos").select("status")
      .eq("escola_id",event.escola_id).eq("aluno_id",student).eq("meta->>lote_id",lot);
    if(lotError)throw new Error("MANUAL_PAYMENT_BATCH_QUERY_FAILED");
    if(!items?.length||items.some(item=>item.status!=="settled"))return;
  }
  const {data:aluno,error:studentError}=await admin.from("alunos").select("email,encarregado_email").eq("id",student).eq("escola_id",event.escola_id).maybeSingle();
  if(studentError)throw new Error("MANUAL_PAYMENT_STUDENT_QUERY_FAILED");
  const to=registeredPaymentEmail(aluno?.email,aluno?.encarregado_email);
  if(!to)return;
  const text="A escola confirmou o pagamento da propina no KLASSE. Consulte o estado e o recibo no Portal do Aluno: https://app.klasse.ao";
  const result=await sendMail({to,subject:"KLASSE · Pagamento de propina confirmado",text,html:buildKlasseEmailHtml({title:"Pagamento de propina confirmado",text:"A escola confirmou o pagamento da propina no KLASSE.\n\nConsulte o estado e o recibo no Portal do Aluno.",action:{label:"Abrir Portal do Aluno",url:"https://app.klasse.ao"}}),idempotencyKey:event.idempotency_key??event.id});
  if(!result.ok)throw new Error("MANUAL_PAYMENT_EMAIL_FAILED");
}

async function sendSaasBillingEmail(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent) {
  const context = await admin.rpc("saas_billing_email_context", { p_event: event.id });
  if (context.error) throw new Error("SAAS_BILLING_EMAIL_CONTEXT_FAILED");
  if (context.data?.skip === true) return;
  const c=context.data;
  if(!c || c.school_id!==event.escola_id || c.idempotency_key!==event.idempotency_key || typeof c.to!=="string") throw new Error("SAAS_BILLING_EMAIL_CONTEXT_INVALID");
  const copy=billingEmailCopy(c.kind,c.data);
  const link="https://app.klasse.ao/escola/"+encodeURIComponent(c.school_id)+"/admin/configuracoes/assinatura";
  const mail=await buildLifecycleReminderEmail({subject:"KLASSE · "+copy.title,title:copy.title,previewText:copy.preview,centroNome:c.school_name,organizationLabel:"Escola",message:copy.message,actionUrl:link,actionLabel:"Consultar assinatura"});
  const result=await sendMail({to:c.to,subject:mail.subject,html:mail.html,text:mail.text,idempotencyKey:c.idempotency_key});
  if(!result.ok)throw new Error("SAAS_BILLING_EMAIL_DELIVERY_FAILED");
}

async function sendGradeDeadlineDigestEmail(admin: NonNullable<ReturnType<typeof getAdminClient>>, event: OutboxEvent): Promise<void | "suppressed"> {
  // Payload académico estruturado (versionado): valida em runtime e
  // renderiza no renderer partilhado. Inválido = falha sem envio.
  // Payload sem kind académico é legado genérico e segue o caminho
  // antigo intacto — fila antiga não é reprocessada nem convertida.
  if (isAcademicEmailPayload(event.payload)) {
    const payload = parseAcademicEmailPayload(event.payload);
    if (!payload || payload.report.escolaId !== event.escola_id || !payload.recipientUserId) {
      throw new Error("ACADEMIC_EMAIL_PAYLOAD_INVALID");
    }
    // Gate, opt-in, vínculo, papel, suspensão e endereço actuais num
    // único contrato restrito à service_role. Erro técnico não autoriza enviar.
    const recipient = await admin.rpc("grade_deadline_email_recipient_allowed_v1", {
      p_escola_id: event.escola_id,
      p_user_id: payload.recipientUserId,
      p_professor_id: payload.audience === "professor" ? payload.professor!.professorId : null,
      p_audience: payload.audience,
      p_email: payload.to,
    });
    if (recipient.error || typeof recipient.data !== "boolean") {
      throw new Error("ACADEMIC_EMAIL_RECIPIENT_UNAVAILABLE");
    }
    if (!recipient.data) return "suppressed";
    const rendered = renderAcademicEmail(payload);
    const result = await sendMail({
      to: payload.to, subject: rendered.subject, text: rendered.text,
      html: rendered.html, idempotencyKey: event.idempotency_key ?? event.id,
    });
    if (!result.ok) throw new Error("GRADE_DEADLINE_DIGEST_EMAIL_FAILED");
    return;
  }
  const to=event.payload?.to, subject=event.payload?.subject, text=event.payload?.text;
  if(typeof to!=="string"||!to||typeof subject!=="string"||typeof text!=="string")throw new Error("GRADE_DEADLINE_DIGEST_CONTEXT_INVALID");
  const html=buildKlasseEmailHtml({title:subject.replace(/^KLASSE\s*[—·-]\s*/,""),text});
  const result=await sendMail({to,subject,text,html,idempotencyKey:event.idempotency_key??event.id});
  if(!result.ok)throw new Error("GRADE_DEADLINE_DIGEST_EMAIL_FAILED");
}

async function runOutboxWorker(req: Request) {
  if (!isAuthorizedJobRequest(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const admin = getAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, error: "Server misconfigured" }, { status: 500 });
  }

  const processTopic = async (
    topic: string,
    handler: (event: OutboxEvent) => Promise<void | "suppressed">
  ) => {
    const { data: events, error } = await admin.rpc("claim_outbox_events", {
      p_topic: topic,
      p_limit: 25,
    });

    if (error) {
      throw new Error(`[${topic}] ${error.message}`);
    }

    const items = (events || []) as OutboxEvent[];
    const results = [] as Array<{ id: string; status: string; error?: string }>;

    for (const event of items) {
      let phase: "handler" | "persist" = "handler";
      try {
        const outcome = await handler(event);
        phase = "persist";
        if (outcome === "suppressed") {
          // Não classificar como entregue um e-mail que nunca saiu. O enum
          // só dispõe de dead como terminal sem envio; não haverá replay.
          const { error: suppressError } = await admin.from("outbox_events").update({
            status: "dead", processed_at: null, last_error: "ACADEMIC_EMAIL_SUPPRESSED",
            next_attempt_at: new Date().toISOString(), locked_at: null, locked_by: null,
          }).eq("id", event.id).eq("escola_id", event.escola_id);
          if (suppressError) throw suppressError;
          results.push({ id: event.id, status: "suppressed" });
          continue;
        }
        await markEvent(admin, event, "sent");
        results.push({ id: event.id, status: "sent" });
      } catch (err: unknown) {
        const message = "OUTBOX_ERROR:" + phase + ":" + outboxErrorCode(err);
        console.error("[outbox] processing failed", { eventId: event.id, phase, code: outboxErrorCode(err) });
        await markEvent(admin, event, "failed", message);
        results.push({ id: event.id, status: "failed", error: message });
      }
    }

    return results;
  };

  // Execução limitada a um tópico (schedule diário dos prazos de notas):
  // só o digest é processado — nenhum outro tópico/fila é tocado, para o
  // agendamento não disparar pendências antigas de outros fluxos.
  const topicParam = new URL(req.url).searchParams.get("topic");
  if (topicParam !== null) {
    if (topicParam !== "grade_deadline_digest_email") {
      return NextResponse.json({ ok: false, error: "topic_not_allowed" }, { status: 400 });
    }
    const gradeDeadlineEmailResults = await processTopic("grade_deadline_digest_email", event=>sendGradeDeadlineDigestEmail(admin,event));
    return NextResponse.json({
      ok: true,
      topic: topicParam,
      processed: gradeDeadlineEmailResults.length,
      sent: gradeDeadlineEmailResults.filter((r) => r.status === "sent").length,
      failed: gradeDeadlineEmailResults.filter((r) => r.status === "failed").length,
      suppressed: gradeDeadlineEmailResults.filter((r) => r.status === "suppressed").length,
      results: gradeDeadlineEmailResults,
    });
  }

  // Reuse the registered daily worker; never introduce a second billing-email scheduler.
  const queuedBillingReminders=await admin.rpc("saas_billing_queue_reminders");
  if(queuedBillingReminders.error)console.error("SAAS_BILLING_REMINDERS_QUEUE_FAILED",{code:queuedBillingReminders.error.code});
  const billingEmailResults=await processTopic("saas_billing_email",event=>sendSaasBillingEmail(admin,event));

  const authResults = await processTopic("auth_provision_student", (event) =>
    provisionStudent(admin, event)
  );
  const registrationAuthResults=await processTopic("auth_provision_student_registration",event=>provisionRegisteredStudent(admin,event));

  // Receipt-topic events are exclusively consumed by Supabase pg_cron.

  const whatsappResults = await processWhatsappNotifications(admin);
  const communicationWhatsappResults = await processCommunicationOutbox(admin);

  const expedienteEmailResults = await processTopic("secretaria_expediente_email", event => sendExpedienteSummary(admin,event));
  const tuitionEmailResults = await processTopic("financeiro_propina_validada_email", event=>sendManualTuitionConfirmation(admin,event));
  const gradeDeadlineEmailResults = await processTopic("grade_deadline_digest_email", event=>sendGradeDeadlineDigestEmail(admin,event));
  const results = [...billingEmailResults,...authResults,...registrationAuthResults,...expedienteEmailResults,...tuitionEmailResults,...gradeDeadlineEmailResults];
  return NextResponse.json({
    ok: !queuedBillingReminders.error,
    billingReminders: { queued: Number(queuedBillingReminders.data??0), ok: !queuedBillingReminders.error },
    processed: results.length + whatsappResults.length + communicationWhatsappResults.length,
    results,
    whatsapp: whatsappResults,
    communicationWhatsapp: communicationWhatsappResults,
  }, { status: queuedBillingReminders.error ? 503 : 200 });
}

export async function GET(req: Request) {
  return runOutboxWorker(req);
}

export async function POST(req: Request) {
  return runOutboxWorker(req);
}

