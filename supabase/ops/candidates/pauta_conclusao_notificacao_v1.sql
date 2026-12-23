-- Incremental replacement of the existing completion event dispatcher.
-- No new event type, no second event, no historical replay, and no claim that a
-- PDF exists simply because the teacher completed entering grades.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $pre$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.trg_evento_notas_lancadas_fn(public.eventos)'))
    IS DISTINCT FROM '9703629a53f69a97d47edf16dcf7d270'
 THEN RAISE EXCEPTION 'PAUTA_CONCLUSION_NOTICE_PREDECESSOR_CHANGED'; END IF;
END $pre$;
CREATE OR REPLACE FUNCTION public.trg_evento_notas_lancadas_fn(ev public.eventos)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $body$
DECLARE
 r record;
 dest record;
BEGIN
 -- Only the event emitted inside the canonical completion insert may notify.
 -- A client inserting a standalone event, even with a real receipt ID, cannot replay it.
 IF pg_trigger_depth()<2 OR ev.payload->>'workflow' IS DISTINCT FROM 'pauta_concluida'
   OR ev.entidade_tipo IS DISTINCT FROM 'pauta_concluida'
   OR auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM ev.actor_id
   OR public.klasse_auth_session_live() IS NOT TRUE
   OR public.current_tenant_escola_id() IS DISTINCT FROM ev.escola_id THEN RETURN; END IF;
 SELECT pc.id receipt,pc.total_alunos,td.id oferta,td.professor_id,
        t.id turma,t.nome turma_nome,t.ano_letivo,t.session_id ano_id,
        t.classe_num,t.turno,t.letra,cu.nome curso_nome,
        cm.disciplina_id,dc.nome disciplina_nome,pl.numero trimestre
 INTO r
 FROM public.pauta_conclusoes pc
 JOIN public.turma_disciplinas td ON td.id=pc.turma_disciplina_id AND td.escola_id=pc.escola_id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=pc.escola_id
  AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.session_id=t.ano_letivo_id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ativo AND y.arquivado_em IS NULL
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=pc.escola_id
  AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=pc.escola_id
  AND cc.ano_letivo_id=y.id AND cc.status='published'
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=pc.escola_id
 JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id AND pl.escola_id=pc.escola_id
  AND pl.ano_letivo_id=y.id AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL AND pl.numero BETWEEN 1 AND 3
 LEFT JOIN public.cursos cu ON cu.id=t.curso_id AND cu.escola_id=t.escola_id
 WHERE pc.id=ev.entidade_id AND pc.escola_id=ev.escola_id AND pc.concluido_por=ev.actor_id
  AND pc.total_alunos>0
  AND NOT EXISTS(SELECT FROM public.pautas_oficiais po WHERE po.escola_id=pc.escola_id AND po.turma_id=t.id
      AND po.periodo_letivo_id=pl.id AND po.status='SUCCESS');
 IF NOT FOUND THEN RETURN; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('pauta-conclusion:'||r.receipt::text,0)) THEN RETURN; END IF;
 FOR dest IN
  SELECT DISTINCT ON (eu.user_id) eu.user_id,eu.papel
  FROM public.escola_users eu
  JOIN public.profiles p ON p.user_id=eu.user_id AND p.escola_id=eu.escola_id AND p.deleted_at IS NULL
   AND p.role::text=eu.papel::text
  JOIN auth.users u ON u.id=eu.user_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
  WHERE eu.escola_id=ev.escola_id AND eu.tenant_type='k12'
  AND NOT EXISTS(SELECT FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=eu.escola_id AND s.user_id=eu.user_id)
  AND (eu.papel IN ('diretor','diretor_pedagogico','admin','admin_escola','staff_admin','secretaria','admin_secretaria','admin_secretario')
    OR (eu.papel='professor' AND EXISTS(SELECT FROM public.professores pr
       WHERE pr.escola_id=eu.escola_id AND pr.profile_id=eu.user_id AND
        (pr.id=r.professor_id OR EXISTS(SELECT FROM public.turma_disciplinas_professores tp
         WHERE tp.escola_id=eu.escola_id AND tp.turma_id=r.turma AND tp.disciplina_id=r.disciplina_id AND tp.professor_id=pr.id)))))
  AND (NOT cc_security.is_enforced(eu.escola_id) OR eu.papel IN ('admin','admin_escola','staff_admin','diretor')
   OR EXISTS(SELECT FROM public.escola_turma_polos tp
      JOIN public.escola_user_polos up ON up.escola_id=tp.escola_id AND up.polo_id=tp.polo_id
      JOIN public.escola_polos po ON po.escola_id=tp.escola_id AND po.id=tp.polo_id AND po.ativo
      WHERE tp.escola_id=eu.escola_id AND tp.turma_id=r.turma AND tp.ano_letivo=r.ano_letivo AND up.user_id=eu.user_id))
  AND NOT EXISTS(SELECT FROM public.notificacoes n JOIN public.eventos e ON e.id=n.evento_id
   WHERE n.escola_id=ev.escola_id AND n.destinatario_id=eu.user_id AND e.escola_id=ev.escola_id
    AND e.entidade_tipo='pauta_concluida' AND e.entidade_id=r.receipt)
  ORDER BY eu.user_id,CASE WHEN eu.papel='professor' THEN 1 ELSE 0 END,eu.papel
 LOOP
  PERFORM public.inserir_notificacao(
    ev.escola_id,ev.id,dest.user_id,
    'Lançamento concluído · '||r.trimestre||'.º trimestre',
    concat_ws(' · ',r.turma_nome,r.curso_nome,r.disciplina_nome,r.total_alunos||' alunos'),
    'info'::public.notificacao_prioridade,'Consultar pauta',
    CASE WHEN dest.papel='professor' THEN '/escola/'||ev.escola_id||'/professor/notas?ano_letivo_id='||r.ano_id||'&turma_id='||r.turma||'&disciplina_id='||r.disciplina_id||'&trimestre='||r.trimestre
     WHEN dest.papel IN ('secretaria','admin_secretaria','admin_secretario') THEN '/escola/'||ev.escola_id||'/secretaria/documentos-oficiais?ano_letivo_id='||r.ano_id
     ELSE '/escola/'||ev.escola_id||'/operacoes/documentos-oficiais?ano_letivo_id='||r.ano_id END);
 END LOOP;
EXCEPTION WHEN OTHERS THEN
 -- Delivery must never roll back an academically valid completion.
 RAISE WARNING 'PAUTA_CONCLUSION_NOTICE_FAILED %',SQLSTATE;
END;
$body$;
-- Preserve the existing private dispatcher ACL.
COMMIT;
