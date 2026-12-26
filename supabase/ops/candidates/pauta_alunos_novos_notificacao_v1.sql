-- Incremental, install only after pedagogical_pauta_revalidation_v2.sql.
-- Notify once per recipient/offering/term, never replay previous enrollments.
-- Only a newly active eligible enrollment in an open, current academic offering
-- with an existing receipt and a genuinely missing required component qualifies.
-- Deferred execution sees the final curricular selection after enrollment.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $pre$
BEGIN
 IF to_regprocedure('klasse_private.pauta_components_v2(uuid,uuid,jsonb,integer)') IS NULL
   OR to_regprocedure('klasse_private.notify_pauta_alunos_novos()') IS NOT NULL
   OR EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.matriculas'::regclass AND tgname='trg_pauta_alunos_novos')
 THEN RAISE EXCEPTION 'PAUTA_NOTIFICATION_PREDECESSOR_CHANGED'; END IF;
END $pre$;

CREATE FUNCTION klasse_private.notify_pauta_alunos_novos()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record; v_evento uuid; v_chave text; v_turma text; v_destinatarios uuid[]; m public.matriculas%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' AND OLD.ativo IS TRUE
    AND (OLD.escola_id,OLD.turma_id,OLD.session_id) IS NOT DISTINCT FROM (NEW.escola_id,NEW.turma_id,NEW.session_id)
 THEN RETURN NEW; END IF;
 -- A deferred trigger may run after a later update/delete in the same txn.
 SELECT * INTO m FROM public.matriculas x WHERE x.id=NEW.id AND x.escola_id=NEW.escola_id;
 IF NOT FOUND OR m.ativo IS DISTINCT FROM true OR m.turma_id IS NULL OR m.session_id IS NULL THEN RETURN NEW; END IF;
 FOR r IN
  SELECT pc.turma_disciplina_id, pl.numero AS trimestre, pl.id AS periodo_id,
         td.professor_id, cm.disciplina_id, dc.nome AS disciplina_nome,
         t.nome AS turma_nome, t.classe_num, t.turno, t.letra, t.ano_letivo, cu.nome AS curso_nome
  FROM public.pauta_conclusoes pc
  JOIN public.turma_disciplinas td ON td.id=pc.turma_disciplina_id AND td.escola_id=m.escola_id
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=m.escola_id AND t.id=m.turma_id
   AND t.session_id=m.session_id AND t.ano_letivo_id=m.session_id AND t.ano_letivo=m.ano_letivo
   AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
  JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id AND y.ano=m.ano_letivo
   AND y.ativo AND y.arquivado_em IS NULL
  LEFT JOIN public.cursos cu ON cu.id=t.curso_id AND cu.escola_id=m.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=m.escola_id
   AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=m.escola_id
   AND cc.ano_letivo_id=m.session_id AND cc.status='published'
  JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=m.escola_id
  JOIN public.periodos_letivos pl ON pl.id=pc.periodo_letivo_id AND pl.escola_id=m.escola_id
   AND pl.ano_letivo_id=m.session_id AND pl.tipo::text='TRIMESTRE' AND pl.offering_id IS NULL AND pl.numero BETWEEN 1 AND 3
  WHERE pc.escola_id=m.escola_id
   AND (coalesce(cardinality(td.periodos_ativos),0)=0 OR pl.numero=ANY(td.periodos_ativos))
   AND NOT EXISTS (SELECT 1 FROM public.pautas_oficiais po WHERE po.escola_id=m.escola_id AND po.turma_id=t.id AND po.periodo_letivo_id=pl.id AND po.status='SUCCESS')
   AND internal.matricula_curricular_eligible_v1(m.escola_id,m.id,td.id)
   AND EXISTS (SELECT 1 FROM unnest(klasse_private.pauta_components_v2(m.escola_id,td.id,td.avaliacao_modelo_snapshot,pl.numero)) k(code)
     WHERE NOT EXISTS (SELECT 1 FROM public.notas n JOIN public.avaliacoes a ON a.id=n.avaliacao_id AND a.escola_id=m.escola_id
      WHERE n.escola_id=m.escola_id AND n.matricula_id=m.id AND a.turma_disciplina_id=td.id
       AND a.periodo_letivo_id=pl.id AND a.trimestre=pl.numero AND (n.valor IS NOT NULL OR n.is_isento)
       AND CASE WHEN upper(btrim(a.tipo))='PT' THEN 'NPT' ELSE upper(btrim(a.tipo)) END=k.code))
  LOOP
   v_chave := 'pauta_alunos_novos:' || r.trimestre || ':' || r.turma_disciplina_id || ':' || r.trimestre;
   -- One concurrent transaction may emit; another import does not need to
   -- block enrollment while it waits on notifications.
   IF NOT pg_try_advisory_xact_lock(hashtextextended('pauta-notice:'||m.escola_id::text||':'||v_chave,0)) THEN CONTINUE; END IF;
   SELECT array_agg(DISTINCT eu.user_id) INTO v_destinatarios
   FROM public.escola_users eu
   JOIN public.profiles p ON p.user_id=eu.user_id AND p.escola_id=eu.escola_id AND p.deleted_at IS NULL AND p.role::text=eu.papel::text
   JOIN auth.users u ON u.id=eu.user_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
   WHERE eu.escola_id=m.escola_id AND eu.tenant_type='k12'
   AND NOT EXISTS(SELECT FROM klasse_presence_private.school_staff_suspensions s WHERE s.school_id=eu.escola_id AND s.user_id=eu.user_id)
   AND (eu.papel IN ('diretor','diretor_pedagogico')
        OR (eu.papel='professor' AND EXISTS(
             SELECT 1 FROM public.professores pf
             WHERE pf.escola_id=m.escola_id AND pf.profile_id=eu.user_id AND (
               pf.id=r.professor_id OR EXISTS(SELECT 1 FROM public.turma_disciplinas_professores tp
                  WHERE tp.escola_id=m.escola_id AND tp.turma_id=m.turma_id AND tp.disciplina_id=r.disciplina_id AND tp.professor_id=pf.id)))))
   AND (NOT cc_security.is_enforced(m.escola_id) OR lower(coalesce(eu.papel,'')) IN ('admin','admin_escola','staff_admin','diretor')
        OR EXISTS(SELECT 1 FROM public.escola_turma_polos tp
         JOIN public.escola_user_polos up ON up.escola_id=tp.escola_id AND up.polo_id=tp.polo_id
         JOIN public.escola_polos p ON p.escola_id=tp.escola_id AND p.id=tp.polo_id AND p.ativo
         WHERE tp.escola_id=m.escola_id AND tp.turma_id=m.turma_id AND tp.ano_letivo=r.ano_letivo AND up.user_id=eu.user_id))
   AND eu.user_id IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM public.notificacoes n WHERE n.escola_id=m.escola_id AND n.destinatario_id=eu.user_id
    AND n.agrupamento_chave=v_chave AND NOT n.arquivada AND n.created_at>=now()-interval '24 hours');
   IF coalesce(cardinality(v_destinatarios),0)=0 THEN CONTINUE; END IF;
   v_turma := coalesce(nullif(concat_ws(' · ',
     CASE WHEN r.classe_num IS NOT NULL THEN r.classe_num || '.ª Classe' END,r.curso_nome,
     CASE upper(coalesce(r.turno,'')) WHEN 'M' THEN 'Manhã' WHEN 'MANHA' THEN 'Manhã' WHEN 'MATINAL' THEN 'Manhã' WHEN 'T' THEN 'Tarde' WHEN 'TARDE' THEN 'Tarde' WHEN 'N' THEN 'Noite' WHEN 'NOITE' THEN 'Noite' END,
     CASE WHEN r.letra IS NOT NULL THEN 'Turma ' || r.letra END),''),r.turma_nome);
   INSERT INTO public.eventos(escola_id,tipo,payload,entidade_tipo)
   VALUES(m.escola_id,'sistema.funcionalidade',jsonb_build_object('key','PAUTA_ALUNOS_NOVOS_SEM_NOTAS','agrupamento_chave',v_chave),'notificacao_pauta') RETURNING id INTO v_evento;
   INSERT INTO public.notificacoes(escola_id,evento_id,destinatario_id,titulo,corpo,prioridade,action_label,action_url,gatilho,tipo,agrupamento_chave)
   SELECT m.escola_id,v_evento,d,'Alunos novos sem notas do '||r.trimestre||'.º trimestre',
          v_turma||' · '||r.disciplina_nome||': há alunos novos sem notas. A pauta voltou a pendente.',
          'aviso',CASE WHEN p.role::text='professor' THEN 'Lançar notas' ELSE 'Consultar pauta' END,
          CASE WHEN p.role::text='professor' THEN '/escola/'||m.escola_id||'/professor/notas?ano_letivo_id='||m.session_id||'&turma_id='||m.turma_id||'&disciplina_id='||r.disciplina_id||'&trimestre='||r.trimestre
           ELSE '/escola/'||m.escola_id||'/operacoes/documentos-oficiais?ano_letivo_id='||m.session_id END,
          'S','A',v_chave FROM unnest(v_destinatarios) d
          JOIN public.profiles p ON p.user_id=d AND p.escola_id=m.escola_id AND p.deleted_at IS NULL;
  END LOOP;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 -- Notification is best-effort; no enrollment may be lost due to its inbox.
 RAISE WARNING 'PAUTA_NEW_ENROLLMENT_NOTICE_FAILED %', SQLSTATE;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION klasse_private.notify_pauta_alunos_novos() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER trg_pauta_alunos_novos
AFTER INSERT OR UPDATE ON public.matriculas
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION klasse_private.notify_pauta_alunos_novos();
COMMIT;
