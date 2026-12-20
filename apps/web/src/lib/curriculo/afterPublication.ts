import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "~types/supabase";
import { emitirEvento } from "@/lib/eventos/emitirEvento";
import { dispatchProfessorNotificacao } from "@/lib/notificacoes/dispatchProfessorNotificacao";

type Scope = { cursoId: string; classeId: string | null; version: number; publishedId: string | null };

export async function afterCurriculumPublication(args: {
  supabase: SupabaseClient<Database>;
  escolaId: string;
  anoLetivoId: string;
  actorId: string;
  scopes: Scope[];
  eventContext?: { rebuild_turmas: boolean; existing_turmas_before_publish: number; pendencias_count: number };
}) {
  const { supabase, escolaId, anoLetivoId, actorId, scopes } = args;
  // The official transaction has committed. Failures here are follow-up work,
  // never a failed publication. Retain legacy event shape per exact scope.
  const events = await Promise.allSettled(scopes.map(scope => emitirEvento(supabase, {
    escola_id: escolaId, tipo: "curriculo.published",
    payload: { curso_id: scope.cursoId, classe_id: scope.classeId,
      ano_letivo_id: anoLetivoId, version: scope.version, rebuild_turmas: false, ...args.eventContext },
    actor_id: actorId, actor_role: "admin", entidade_tipo: "curriculo",
    entidade_id: scope.publishedId,
  })));
  let notificationPending = false;
  try {
    const notified = await dispatchProfessorNotificacao({
      escolaId, key: "CURRICULO_PUBLICADO", actorId, actorRole: "admin", agrupamentoTTLHoras: 24,
    });
    notificationPending = !notified.ok;
  } catch {
    notificationPending = true;
  }
  // Review only the operational turmas in the affected course/class pairs.
  // Do not rebuild or overwrite an existing published or draft schedule.
  // Pagination is bounded to avoid silently truncating a large school.
  let scheduleReview: { id: string; nome: string }[] = [];
  let scheduleReviewPending = false;
  try {
    const courseIds = [...new Set(scopes.map(s => s.cursoId))];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await supabase.from("turmas")
        .select("id,nome,curso_id,classe_id")
        .eq("escola_id", escolaId).eq("ano_letivo_id", anoLetivoId)
        .eq("status_validacao", "ativo").eq("status_fecho", "ABERTO")
        .in("curso_id", courseIds).order("id").range(offset, offset + 499);
      if (error) throw error;
      const rows = data ?? [];
      scheduleReview.push(...rows.filter(t => scopes.some(s =>
        t.curso_id === s.cursoId && (s.classeId === null || t.classe_id === s.classeId)
      )).map(t => ({ id: t.id, nome: t.nome ?? t.id })));
      if (rows.length < 500) break;
      if (offset >= 4500) { scheduleReviewPending = true; break; }
    }
  } catch {
    scheduleReviewPending = true;
    scheduleReview = [];
  }
  return { eventsPending: events.some(r => r.status === "rejected"),
    notificationPending, scheduleReview, scheduleReviewPending };
}
