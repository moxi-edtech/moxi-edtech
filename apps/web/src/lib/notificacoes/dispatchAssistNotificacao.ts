import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { K12_FINANCEIRO_ROLE_GROUP, K12_SECRETARIA_ROLE_GROUP, K12_INSTITUTIONAL_ROLES } from "@/lib/roles";
import type { AssistAssignmentTarget } from "@/lib/setupContextualResolution";
import { signalCommittedPushNotifications } from "./signalCommittedPushNotifications";

/**
 * Hand an Assist finding to the responsible role over the existing
 * eventos/notificacoes model. Eventos are immutable (audit trail);
 * notificacoes dedupe by agrupamento_chave. Payload carries no PII:
 * only the finding code, school year and target role group.
 * Recipients are resolved server-side by role — never chosen by the client.
 */
const TARGET_ROLES: Record<AssistAssignmentTarget, readonly string[]> = {
  financeiro: K12_FINANCEIRO_ROLE_GROUP,
  secretaria: K12_SECRETARIA_ROLE_GROUP,
  direcao: K12_INSTITUTIONAL_ROLES,
};

export async function dispatchAssistNotificacao({ supabase, escolaId, code, anoLetivoId, target, title, actorId }: {
  supabase: SupabaseClient<Database>;
  escolaId: string;
  code: string;
  anoLetivoId: string | null;
  target: AssistAssignmentTarget;
  title: string;
  actorId: string;
}) {
  const agrupamento = `assist:${escolaId}:${anoLetivoId ?? ""}:${code}:${target}`;
  const { data: recipients, error: recipientsError } = await supabase.rpc("get_users_by_role", {
    p_escola_id: escolaId,
    p_roles: [...TARGET_ROLES[target]] as never,
  });
  if (recipientsError) return { ok: false as const, reason: "recipients_error" };
  const recipientList = ((recipients as Array<{ user_id: string }> | null) ?? [])
    .filter(recipient => recipient.user_id !== actorId);
  if (!recipientList.length) return { ok: true as const, notified: 0 };

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: existing } = await supabase.from("notificacoes")
    .select("destinatario_id")
    .eq("escola_id", escolaId)
    .eq("agrupamento_chave", agrupamento)
    .eq("arquivada", false)
    .gte("created_at", since)
    .in("destinatario_id", recipientList.map(r => r.user_id));
  const already = new Set((existing ?? []).map(row => String((row as { destinatario_id: string }).destinatario_id)));
  const toNotify = recipientList.filter(r => !already.has(String(r.user_id)));
  if (!toNotify.length) return { ok: true as const, notified: 0 };

  const { data: evento, error: eventoError } = await supabase.from("eventos")
    .insert({
      escola_id: escolaId,
      tipo: "assist.pendencia.atribuida" as never,
      payload: { code, ano_letivo_id: anoLetivoId, target_role: target, agrupamento_chave: agrupamento },
      actor_id: actorId,
      entidade_tipo: "assist_pendencia",
    })
    .select("id")
    .single();
  if (eventoError || !evento?.id) return { ok: false as const, reason: "evento_error" };

  const { error: insertError } = await supabase.from("notificacoes").insert(toNotify.map(recipient => ({
    escola_id: escolaId,
    evento_id: evento.id,
    destinatario_id: recipient.user_id,
    titulo: title,
    corpo: "Esta pendência foi passada para a sua equipa. Pode resolvê-la no Estado da escola.",
    prioridade: "normal",
    action_label: "Resolver",
    action_url: `/escola/${escolaId}/admin/configuracoes`,
    gatilho: "H",
    tipo: "A",
    modal_id: `assist:${code}`,
    agrupamento_chave: agrupamento,
  })) as never);
  if (insertError) return { ok: false as const, reason: "insert_error" };

  await signalCommittedPushNotifications({ escolaId, eventoId: evento.id });
  return { ok: true as const, notified: toNotify.length };
}
