-- Restore only the expected completion dispatcher; preserve existing ACL and events.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $pre$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.trg_evento_notas_lancadas_fn(public.eventos)'))
    IS DISTINCT FROM '95e6fd9ac63edf220e49554456fa0d80' THEN RAISE EXCEPTION 'PAUTA_CONCLUSION_NOTICE_REVERT_PREDECESSOR_CHANGED'; END IF;
END $pre$;
CREATE OR REPLACE FUNCTION public.trg_evento_notas_lancadas_fn(ev eventos)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_destinatario uuid;
BEGIN
  IF ev.payload->>'workflow' IS DISTINCT FROM 'pauta_concluida' THEN
    RETURN;
  END IF;

  IF ev.payload->>'workflow' = 'pauta_concluida' THEN
    -- Existing event-insertion policies permit authenticated inserts. Never
    -- notify on client-authored claims without the committed completion row.
    IF ev.entidade_tipo IS DISTINCT FROM 'pauta_concluida'
      OR NOT EXISTS (
        SELECT 1 FROM public.pauta_conclusoes pc
        WHERE pc.id = ev.entidade_id AND pc.escola_id = ev.escola_id
          AND pc.concluido_por = ev.actor_id
      )
    THEN
      RETURN;
    END IF;
    FOR v_destinatario IN
      SELECT DISTINCT u.user_id FROM (
        SELECT eu.user_id FROM public.escola_users eu
        WHERE eu.escola_id = ev.escola_id
          AND eu.papel = ANY(ARRAY[
            'secretaria','admin_secretaria','admin_secretario','secretaria_financeiro',
            'admin','admin_escola','staff_admin','diretor'
          ])
        UNION
        SELECT p.user_id FROM public.profiles p
        WHERE p.escola_id = ev.escola_id AND p.deleted_at IS NULL
          AND p.role::text = ANY(ARRAY[
            'secretaria','secretaria_financeiro','admin','admin_escola','staff_admin'
          ])
      ) u
    LOOP
      PERFORM public.inserir_notificacao(
        ev.escola_id, ev.id, v_destinatario,
        'Notas concluídas — ' || coalesce(ev.payload->>'turma_nome','Turma'),
        coalesce(ev.payload->>'disciplina_nome','Disciplina') || ' · ' ||
          coalesce(ev.payload->>'trimestre','?') || '.º trimestre · ' ||
          coalesce(ev.payload->>'total_alunos','0') || ' alunos. ' ||
          coalesce(ev.payload->>'professor_nome','Professor') || ' concluiu o lançamento.',
        'info'::public.notificacao_prioridade,
        'Conferir pauta',
        '/secretaria/notas?turmaId=' || coalesce(ev.payload->>'turma_id','') ||
          '&disciplinaId=' || coalesce(ev.payload->>'disciplina_id','') ||
          '&trimestre=' || coalesce(ev.payload->>'trimestre','1')
      );
    END LOOP;
    RETURN;
  END IF;

  -- Unverified legacy nota events must not generate staff notifications.
  -- Only a committed pauta_conclusoes row may notify Secretaria/Admin.
  RETURN;
END;
$function$;
COMMIT;
