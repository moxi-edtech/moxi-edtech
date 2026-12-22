import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import {
  buildDirectorNotificacao,
  filterDirectorRecipients,
  DIRECTOR_ROLES,
  type DirectorNotificacaoKey,
  type DirectorNotificacaoParams,
} from "./directores";
import { signalCommittedPushNotifications } from "./signalCommittedPushNotifications";

const EVENTO_TIPO_MAP: Record<DirectorNotificacaoKey, string> = {
  NOTAS_PRAZO_PROXIMO: "notas.prazo_proximo_directores",
  NOTAS_PRAZO_EXPIRADO: "notas.prazo_expirado_directores",
  NOTAS_CONCLUIDAS: "notas.concluidas_directores",
  REABERTURA_PEDIDA: "notas.reabertura_pedida",
  REABERTURA_DECIDIDA: "notas.reabertura_decidida",
  PAUTA_ALUNOS_NOVOS_SEM_NOTAS: "pauta.alunos_novos_sem_notas",
  PAUTA_TRIMESTRAL_DISPONIVEL: "pauta.trimestral_disponivel",
};

/**
 * Notifica Director Geral + Director Pedagógico da escola (in-app + push
 * existente). Todas as chaves são académicas — DP nunca recebe financeiro.
 * Dedupe por agrupamento_chave dentro do TTL; actor excluído.
 * Sem service_role: usa o cliente autenticado do chamador, como os
 * dispatchers de secretaria/professor.
 */
export async function dispatchDirectorNotificacao({
  supabase,
  escolaId,
  key,
  params = {},
  actorId = null,
  actorRole = null,
  agrupamentoTTLHoras = 24,
  agrupamentoSufixo = null,
}: {
  supabase?: SupabaseClient<Database> | null;
  escolaId: string;
  key: DirectorNotificacaoKey;
  params?: DirectorNotificacaoParams;
  actorId?: string | null;
  actorRole?: string | null;
  agrupamentoTTLHoras?: number;
  /** Distingue ocorrências (ex.: id do pedido) sem perder dedupe por ocorrência. */
  agrupamentoSufixo?: string | null;
}) {
  const client = supabase ?? await supabaseServerTyped<Database>().catch(() => null);
  if (!client || (!supabase && !(await client.auth.getUser()).data.user)) {
    return { ok: false as const, reason: "client_unavailable" };
  }
  const payload = buildDirectorNotificacao(key, params);
  const { data: recipients, error: recipientsError } = await client.rpc("get_users_by_role", {
    p_escola_id: escolaId,
    p_roles: [...DIRECTOR_ROLES] as any,
  });
  if (recipientsError) return { ok: false as const, reason: "recipients_error" };

  let toNotify = filterDirectorRecipients(
    (recipients as Array<{ user_id: string; role?: string }> | null) ?? [],
    actorId,
  );
  if (toNotify.length === 0) return { ok: true as const, notified: 0 };

  const agrupamentoChave = agrupamentoSufixo
    ? `${payload.agrupamento_chave}:${agrupamentoSufixo}`
    : payload.agrupamento_chave;
  const since = new Date(Date.now() - agrupamentoTTLHoras * 3600_000).toISOString();
  const { data: existing } = await client
    .from("notificacoes")
    .select("destinatario_id")
    .eq("escola_id", escolaId)
    .eq("agrupamento_chave", agrupamentoChave)
    .eq("arquivada", false)
    .gte("created_at", since)
    .in("destinatario_id", toNotify.map((r) => r.user_id));
  const already = new Set((existing ?? []).map((row: any) => String(row.destinatario_id)));
  toNotify = toNotify.filter((r) => !already.has(String(r.user_id)));
  if (toNotify.length === 0) return { ok: true as const, notified: 0 };

  const { data: evento, error: eventoError } = await client
    .from("eventos")
    .insert({
      escola_id: escolaId,
      tipo: EVENTO_TIPO_MAP[key] as any,
      payload: { key, agrupamento_chave: agrupamentoChave },
      actor_id: actorId,
      actor_role: actorRole,
      entidade_tipo: "notificacao_directores",
    })
    .select("id")
    .single();
  if (eventoError || !evento?.id) return { ok: false as const, reason: "evento_error" };

  const inserts = toNotify.map((recipient) => ({
    escola_id: escolaId,
    evento_id: evento.id,
    destinatario_id: recipient.user_id,
    titulo: payload.titulo,
    corpo: payload.corpo,
    prioridade: payload.prioridade,
    action_label: payload.action_label,
    action_url: payload.action_url,
    gatilho: payload.gatilho,
    tipo: payload.tipo,
    agrupamento_chave: agrupamentoChave,
  }));
  const { error: insertError } = await client.from("notificacoes").insert(inserts);
  if (insertError) return { ok: false as const, reason: "insert_error" };

  await signalCommittedPushNotifications({ escolaId, eventoId: evento.id });
  return { ok: true as const, notified: inserts.length };
}
