-- Forward-only school setup and academic follow-up.
-- Public/partner handoffs remain summary-only; contextual writers are explicitly authorized.
BEGIN;
DO $guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='klasse_private.school_operational_readiness_core(uuid,integer)'::regprocedure) IS DISTINCT FROM 'b520ff067de547f679ae97dac713cd45' THEN RAISE EXCEPTION 'SETUP_RESOLUTION_SOURCE_DRIFT: klasse_private.school_operational_readiness_core'; END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='klasse_private.school_setup_metrics_core(uuid,integer)'::regprocedure) IS DISTINCT FROM '33505e2fed855824b78ec3b01c85ef6f' THEN RAISE EXCEPTION 'SETUP_RESOLUTION_SOURCE_DRIFT: klasse_private.school_setup_metrics_core'; END IF;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.get_school_setup_overview(uuid,integer)'::regprocedure) IS DISTINCT FROM '22d3903043212ce0233131f931c11f58' THEN RAISE EXCEPTION 'SETUP_RESOLUTION_SOURCE_DRIFT: public.get_school_setup_overview'; END IF;
END $guard$;

-- Assessment execution is an explicit attestation, not a scheduling or grade state.
DO $assessment_preflight$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.calendario_avaliacoes_validate()')) IS DISTINCT FROM '5f34abddf3f015e78da64e52ac37b52b'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.calendario_avaliacoes_audit_trigger()')) IS DISTINCT FROM '64cd01c39e2d099a0bb16dc3788851f1'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.calendario_avaliacoes_turma_ativa_guard()')) IS DISTINCT FROM '2f7bb23fc95bf7ab6a6307ef2ac7ae30'
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_SOURCE_DRIFT'; END IF;
END $assessment_preflight$;

ALTER TABLE public.calendario_avaliacoes
 ADD COLUMN realizacao_confirmada_em timestamptz,
 ADD COLUMN realizacao_confirmada_por uuid,
 ADD COLUMN realizacao_revisao_motivo text,
 ADD CONSTRAINT calendario_avaliacoes_realizacao_consistente CHECK(
   (realizacao_confirmada_em IS NULL AND realizacao_confirmada_por IS NULL
     AND (realizacao_revisao_motivo IS NULL OR realizacao_revisao_motivo IN ('registo_incorrecto','nao_realizada','reagendamento')))
   OR (realizacao_confirmada_em IS NOT NULL AND realizacao_confirmada_por IS NOT NULL
       AND realizacao_revisao_motivo IS NULL AND estado='publicado' AND published_at IS NOT NULL)
 );
CREATE INDEX calendario_avaliacoes_realizacao_pendente_idx ON public.calendario_avaliacoes(escola_id,ano_letivo_id,data,id)
 WHERE estado='publicado' AND realizacao_confirmada_em IS NULL AND published_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_realizacao_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $realizacao$
DECLARE v_changed boolean;
BEGIN
 IF TG_OP='DELETE' THEN
   IF OLD.realizacao_confirmada_em IS NOT NULL THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
   RETURN OLD;
 END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.realizacao_confirmada_em IS NOT NULL OR NEW.realizacao_confirmada_por IS NOT NULL OR NEW.realizacao_revisao_motivo IS NOT NULL
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_REQUIRES_PUBLICATION' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 v_changed:=ROW(NEW.realizacao_confirmada_em,NEW.realizacao_confirmada_por,NEW.realizacao_revisao_motivo)
   IS DISTINCT FROM ROW(OLD.realizacao_confirmada_em,OLD.realizacao_confirmada_por,OLD.realizacao_revisao_motivo);
 IF NOT v_changed AND OLD.realizacao_confirmada_em IS NULL THEN RETURN NEW; END IF;
 -- The trigger is authoritative for direct PostgREST writes as well as the API.
 IF (to_jsonb(NEW)-ARRAY['realizacao_confirmada_em','realizacao_confirmada_por','realizacao_revisao_motivo','updated_at','updated_by'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['realizacao_confirmada_em','realizacao_confirmada_por','realizacao_revisao_motivo','updated_at','updated_by'])
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_IMMUTABLE' USING ERRCODE='23514'; END IF;
 IF NOT v_changed THEN RETURN NEW; END IF;
 IF (SELECT auth.uid()) IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.user_has_role_in_school(NEW.escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','admin_secretario','secretaria','secretaria_financeiro','diretor']),false)
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF OLD.estado IS DISTINCT FROM 'publicado' OR OLD.published_at IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
   WHERE t.id=OLD.turma_id AND t.escola_id=OLD.escola_id AND t.session_id=OLD.ano_letivo_id
   AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   AND y.ativo IS TRUE AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_SCOPE_INVALID' USING ERRCODE='23514'; END IF;
 IF OLD.realizacao_confirmada_em IS NULL THEN
   IF NEW.realizacao_confirmada_em IS NULL OR NEW.realizacao_revisao_motivo IS NOT NULL
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_INVALID' USING ERRCODE='23514'; END IF;
   -- Without a scheduled end, wait until the next Luanda civil day.
   IF clock_timestamp() < (CASE WHEN OLD.fim IS NULL THEN (OLD.data+1)::timestamp ELSE OLD.data+OLD.fim END AT TIME ZONE 'Africa/Luanda')
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_NOT_DUE' USING ERRCODE='23514'; END IF;
   NEW.realizacao_confirmada_em:=clock_timestamp();
   NEW.realizacao_confirmada_por:=auth.uid();
 ELSE
   IF NEW.realizacao_confirmada_em IS NOT NULL OR NEW.realizacao_revisao_motivo IS NULL
   OR NEW.realizacao_revisao_motivo NOT IN ('registo_incorrecto','nao_realizada','reagendamento')
   THEN RAISE EXCEPTION 'ASSESSMENT_REALIZATION_REVISION_REQUIRED' USING ERRCODE='23514'; END IF;
   NEW.realizacao_confirmada_por:=NULL;
 END IF;
 RETURN NEW;
END $realizacao$;
REVOKE ALL ON FUNCTION public.calendario_avaliacoes_realizacao_guard() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_calendario_avaliacoes_realizacao
 BEFORE INSERT OR UPDATE OR DELETE ON public.calendario_avaliacoes FOR EACH ROW
 EXECUTE FUNCTION public.calendario_avaliacoes_realizacao_guard();

CREATE OR REPLACE FUNCTION public.calendario_avaliacoes_audit_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.calendario_avaliacoes_auditoria
    (escola_id, avaliacao_id, actor_id, acao, antes, depois)
  VALUES
    (NEW.escola_id, NEW.id, auth.uid(),
     CASE WHEN TG_OP = 'INSERT' THEN 'CRIADA'
          WHEN NEW.estado = 'publicado' AND OLD.estado IS DISTINCT FROM NEW.estado THEN 'PUBLICADA'
          WHEN NEW.estado = 'cancelado' AND OLD.estado IS DISTINCT FROM NEW.estado THEN 'CANCELADA'
          WHEN OLD.realizacao_confirmada_em IS NULL AND NEW.realizacao_confirmada_em IS NOT NULL THEN 'REALIZACAO_CONFIRMADA'
          WHEN OLD.realizacao_confirmada_em IS NOT NULL AND NEW.realizacao_confirmada_em IS NULL THEN 'REALIZACAO_REVOGADA'
          ELSE 'ALTERADA' END,
     CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END,
     to_jsonb(NEW));
  RETURN NEW;
END;
$$;

-- First-publication context: use the same lock and writer, not a second scheduler.
DO $timetable_preflight$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)')) IS DISTINCT FROM 'd301b15f293f9e45e9a1ffbd4a82d5d1'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.horario_assert_writer(uuid)')) IS DISTINCT FROM 'ec15a862ebb465aae4f42bcfc8bfac1c'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.horario_guard_row_lock(uuid)')) IS DISTINCT FROM 'fb14eccee36899b828dcc59c25eefb90'
 THEN RAISE EXCEPTION 'TIMETABLE_WRITER_DRIFT'; END IF;
END $timetable_preflight$;
CREATE FUNCTION public.upsert_quadro_horarios_versao_atomic(
 p_escola_id uuid,p_turma_id uuid,p_versao_id uuid,p_items jsonb,p_publish boolean,p_only_unpublished boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $first_publication$
BEGIN
 IF p_only_unpublished IS DISTINCT FROM true THEN RAISE EXCEPTION 'HORARIO_INVALID_CONTEXT' USING ERRCODE='22023'; END IF;
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.horario_assert_writer(p_escola_id);
 PERFORM public.horario_guard_row_lock(p_escola_id);
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos a
   ON a.id=t.session_id AND a.escola_id=t.escola_id AND a.id=t.ano_letivo_id AND a.ano=t.ano_letivo
   WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL
   AND t.status_validacao='ativo' AND t.status_fecho='ABERTO')
 THEN RAISE EXCEPTION 'HORARIO_STALE: turma indisponivel' USING ERRCODE='40001'; END IF;
 IF EXISTS(SELECT 1 FROM public.horario_versoes hv WHERE hv.escola_id=p_escola_id
   AND hv.turma_id=p_turma_id AND hv.status='publicada')
 THEN RAISE EXCEPTION 'HORARIO_STALE: horario ja publicado' USING ERRCODE='40001'; END IF;
 RETURN public.upsert_quadro_horarios_versao_atomic(p_escola_id,p_turma_id,p_versao_id,p_items,p_publish);
END $first_publication$;
REVOKE ALL ON FUNCTION public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean,boolean) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean,boolean) TO authenticated;

-- Documentary council records; no grade writes, invented dates or onboarding requirements.
CREATE TABLE klasse_private.school_council_minutes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 escola_id uuid NOT NULL REFERENCES public.escolas(id),
 ano_letivo_id uuid NOT NULL REFERENCES public.anos_letivos(id),
 turma_id uuid NOT NULL REFERENCES public.turmas(id),
 periodo_letivo_id uuid NOT NULL REFERENCES public.periodos_letivos(id),
 revision integer NOT NULL CHECK(revision>0),
 previous_id uuid REFERENCES klasse_private.school_council_minutes(id),
 realizada_em date NOT NULL,
 participantes text NOT NULL CHECK(char_length(btrim(participantes)) BETWEEN 1 AND 4000),
 deliberacoes text NOT NULL CHECK(char_length(btrim(deliberacoes)) BETWEEN 1 AND 12000),
 revisao_motivo text,
 registado_por uuid NOT NULL,
 registado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(escola_id,ano_letivo_id,turma_id,periodo_letivo_id,revision),
 CHECK((revision=1 AND previous_id IS NULL AND revisao_motivo IS NULL)
 OR (revision>1 AND previous_id IS NOT NULL AND char_length(btrim(coalesce(revisao_motivo,''))) BETWEEN 1 AND 1000))
);
ALTER TABLE klasse_private.school_council_minutes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON klasse_private.school_council_minutes FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.school_council_minutes_v1(p_escola_id uuid,p_year uuid,p_action text,p_turma uuid DEFAULT NULL,p_period uuid DEFAULT NULL,p_payload jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $council$
DECLARE v_actor uuid:=auth.uid(); v_year public.anos_letivos%ROWTYPE; v_period public.periodos_letivos%ROWTYPE;
 v_previous klasse_private.school_council_minutes%ROWTYPE; v_row klasse_private.school_council_minutes%ROWTYPE;
 v_date date; v_expected uuid; v_participants text; v_decisions text; v_reason text; v_cursor uuid; v_rows jsonb;
BEGIN
 -- Explicit membership, not the legacy role expansion (which includes finance-only roles).
 IF v_actor IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL)
 OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_actor
   AND lower(btrim(eu.papel)) IN ('admin','admin_escola','staff_admin','admin_financeiro','secretaria','admin_secretaria','admin_secretario','diretor','diretor_geral','diretor_pedagogico'))
 THEN RAISE EXCEPTION 'COUNCIL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT * INTO v_year FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'COUNCIL_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 IF p_action='list' THEN
   v_cursor:=nullif(p_payload->>'cursor','')::uuid;
   SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id),'[]'::jsonb) INTO v_rows FROM (
     SELECT t.id,t.nome,t.turno,CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('nome',c.nome) END AS curso,
       CASE WHEN cl.id IS NOT NULL THEN jsonb_build_object('nome',cl.nome) END AS classe
     FROM public.turmas t LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
     LEFT JOIN public.classes cl ON cl.id=t.classe_id AND cl.escola_id=t.escola_id
     WHERE t.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=v_year.ano
       AND t.status_validacao='ativo' AND (v_cursor IS NULL OR t.id>v_cursor)
       AND (v_year.ativo IS NOT TRUE OR t.status_fecho='ABERTO' OR EXISTS(
         SELECT 1 FROM klasse_private.school_council_minutes m WHERE m.escola_id=p_escola_id AND m.ano_letivo_id=p_year AND m.turma_id=t.id))
     ORDER BY t.id LIMIT 101
   ) t;
   RETURN jsonb_build_object('ok',true,'active',v_year.ativo IS TRUE AND v_year.arquivado_em IS NULL,'turmas',v_rows,
     'periodos',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'numero',p.numero,'data_inicio',p.data_inicio) ORDER BY p.numero),'[]'::jsonb)
       FROM public.periodos_letivos p WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE'
         AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3 AND p.data_inicio<=(now() AT TIME ZONE 'Africa/Luanda')::date));
 END IF;
 IF p_action='evidence' THEN
   IF NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_escola_id
     AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=v_year.ano)
   THEN RAISE EXCEPTION 'COUNCIL_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
   RETURN jsonb_build_object('ok',true,'count',(SELECT count(DISTINCT m.periodo_letivo_id)
     FROM klasse_private.school_council_minutes m JOIN public.periodos_letivos p ON p.id=m.periodo_letivo_id
       AND p.escola_id=m.escola_id AND p.ano_letivo_id=m.ano_letivo_id AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL
     WHERE m.escola_id=p_escola_id AND m.ano_letivo_id=p_year AND m.turma_id=p_turma));
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('detail','record') OR p_turma IS NULL OR p_period IS NULL
 OR NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_escola_id
   AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=v_year.ano)
 THEN RAISE EXCEPTION 'COUNCIL_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_period FROM public.periodos_letivos p WHERE p.id=p_period AND p.escola_id=p_escola_id AND p.ano_letivo_id=p_year
 AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3;
 IF NOT FOUND THEN RAISE EXCEPTION 'COUNCIL_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 IF p_action='detail' THEN
   SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.revision DESC),'[]'::jsonb) INTO v_rows
   FROM (SELECT id,revision,previous_id,realizada_em,participantes,deliberacoes,revisao_motivo,registado_por,registado_em
     FROM klasse_private.school_council_minutes WHERE escola_id=p_escola_id AND ano_letivo_id=p_year
       AND turma_id=p_turma AND periodo_letivo_id=p_period ORDER BY revision DESC LIMIT 21) m;
   RETURN jsonb_build_object('ok',true,'history',v_rows,'editable',v_year.ativo IS TRUE AND v_year.arquivado_em IS NULL
     AND EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_escola_id AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'));
 END IF;
 -- Share the exact class row lock with concurrent changes to the class.
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COUNCIL_CLOSED' USING ERRCODE='40001'; END IF;
 PERFORM 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_escola_id AND t.session_id=p_year
   AND t.ano_letivo_id=p_year AND t.ano_letivo=v_year.ano AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COUNCIL_CLOSED' USING ERRCODE='40001'; END IF;
 -- Re-check period while holding a row lock; no deadline inferred from the MED.
 SELECT * INTO v_period FROM public.periodos_letivos p WHERE p.id=p_period AND p.escola_id=p_escola_id AND p.ano_letivo_id=p_year
   AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'COUNCIL_SCOPE_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO v_previous FROM klasse_private.school_council_minutes m WHERE m.escola_id=p_escola_id AND m.ano_letivo_id=p_year
   AND m.turma_id=p_turma AND m.periodo_letivo_id=p_period ORDER BY revision DESC LIMIT 1;
 v_expected:=nullif(p_payload->>'expected_id','')::uuid;
 IF v_previous.id IS DISTINCT FROM v_expected THEN RAISE EXCEPTION 'COUNCIL_CHANGED' USING ERRCODE='40001'; END IF;
 v_date:=(p_payload->>'realizada_em')::date;
 v_participants:=btrim(p_payload->>'participantes');v_decisions:=btrim(p_payload->>'deliberacoes');v_reason:=nullif(btrim(p_payload->>'revisao_motivo'),'');
 IF v_date IS NULL OR v_date<v_period.data_inicio OR v_date>(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date
 OR char_length(coalesce(v_participants,'')) NOT BETWEEN 1 AND 4000 OR char_length(coalesce(v_decisions,'')) NOT BETWEEN 1 AND 12000
 OR (v_previous.id IS NULL AND v_reason IS NOT NULL) OR (v_previous.id IS NOT NULL AND char_length(coalesce(v_reason,'')) NOT BETWEEN 1 AND 1000)
 THEN RAISE EXCEPTION 'COUNCIL_INVALID_MINUTES' USING ERRCODE='22023'; END IF;
 INSERT INTO klasse_private.school_council_minutes(escola_id,ano_letivo_id,turma_id,periodo_letivo_id,revision,previous_id,realizada_em,participantes,deliberacoes,revisao_motivo,registado_por)
 VALUES(p_escola_id,p_year,p_turma,p_period,coalesce(v_previous.revision,0)+1,v_previous.id,v_date,v_participants,v_decisions,v_reason,v_actor)
 RETURNING * INTO v_row;
 RETURN jsonb_build_object('ok',true,'id',v_row.id,'revision',v_row.revision);
END $council$;
REVOKE ALL ON FUNCTION public.school_council_minutes_v1(uuid,uuid,text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_council_minutes_v1(uuid,uuid,text,uuid,uuid,jsonb) TO authenticated;

-- The live schema has no duplicate groups. Fail closed if the target differs;
-- never delete a row, including rows referenced by ON DELETE CASCADE FKs.
DO $professor_uniqueness$
BEGIN
 IF EXISTS(SELECT 1 FROM public.professores GROUP BY escola_id,profile_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'TEACHER_DUPLICATE_PROFILE_REVIEW_REQUIRED'; END IF;
END $professor_uniqueness$;
SET LOCAL lock_timeout='5s';
CREATE UNIQUE INDEX professores_school_profile_identity_uidx ON public.professores(escola_id,profile_id);
SET LOCAL lock_timeout=DEFAULT;

-- Repair only a known identity or an unambiguous assignment. Never choose
-- between two teachers, manufacture staff details or re-provision Auth.
DO $teacher_repair_preflight$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.assign_professor_turma_disciplina_atomic(uuid,uuid,uuid,uuid,jsonb,jsonb)')) IS DISTINCT FROM 'b8708beb1d910c9e146110153a11e62f'
 THEN RAISE EXCEPTION 'TEACHER_REPAIR_WRITER_DRIFT'; END IF;
END $teacher_repair_preflight$;
CREATE FUNCTION public.school_teacher_repair_v1(p_escola_id uuid,p_year uuid,p_action text,p_kind text DEFAULT NULL,p_target uuid DEFAULT NULL,p_owner uuid DEFAULT NULL,p_expected jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $teacher_repair$
DECLARE v_actor uuid:=auth.uid(); v_profile uuid; v_turma uuid; v_matrix uuid; v_subject uuid; v_owner uuid; v_mirror uuid; v_teacher uuid; v_count int; v_rows jsonb; v_new uuid; v_pair record; v_token jsonb; v_before jsonb;
BEGIN
 IF v_actor IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'TEACHER_REPAIR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.horario_assert_writer(p_escola_id);
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'TEACHER_REPAIR_SCOPE' USING ERRCODE='40001'; END IF;
 IF p_action='list' THEN
   WITH candidates AS (
     SELECT 'academic_mirror'::text kind,t.id target,t.profile_id owner,t.nome_completo professor,NULL::text turma,NULL::text disciplina,NULL::jsonb expected
     FROM public.teachers t JOIN public.profiles p ON p.user_id=t.profile_id AND p.deleted_at IS NULL
     WHERE t.escola_id=p_escola_id AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=t.profile_id AND eu.papel='professor')
       AND NOT EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=t.escola_id AND pr.profile_id=t.profile_id)
     UNION ALL
     SELECT 'assignment',td.id,coalesce(td.professor_id,tdp.professor_id),te.nome_completo,t.nome,dc.nome,NULL::jsonb
     FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
     JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
     JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
     LEFT JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=td.escola_id AND tdp.turma_id=t.id AND tdp.disciplina_id=cm.disciplina_id
     JOIN public.professores pr ON pr.id=coalesce(td.professor_id,tdp.professor_id) AND pr.escola_id=td.escola_id
     JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
     WHERE td.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
       AND ((td.professor_id IS NULL AND tdp.professor_id IS NOT NULL) OR (td.professor_id IS NOT NULL AND tdp.professor_id IS NULL))
       AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
         WHERE x.escola_id=td.escola_id AND x.turma_id=t.id AND xm.disciplina_id=cm.disciplina_id AND x.professor_id IS NOT NULL AND x.professor_id<>pr.id)
     UNION ALL
     SELECT 'conflict',td.id,pr.id,te.nome_completo,t.nome,dc.nome,
       jsonb_build_object('direct',td.professor_id,'mirror',tdp.professor_id,'mirror_id',tdp.id,
         'titular',t.professor_titular_id,'regime',t.regime_docencia,'matrix',cm.id)
     FROM public.turma_disciplinas td
     JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
     JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
     JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
     JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=td.escola_id AND tdp.turma_id=t.id AND tdp.disciplina_id=cm.disciplina_id
     JOIN public.professores pr ON pr.escola_id=td.escola_id AND
       ((t.regime_docencia='monodocencia' AND pr.id=t.professor_titular_id)
       OR (t.regime_docencia<>'monodocencia' AND pr.id IN(td.professor_id,tdp.professor_id)))
     JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
     JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
     WHERE td.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
       AND td.professor_id IS NOT NULL AND tdp.professor_id IS NOT NULL
       AND EXISTS(SELECT 1 FROM public.professores a WHERE a.escola_id=td.escola_id AND a.id=td.professor_id)
       AND EXISTS(SELECT 1 FROM public.professores b WHERE b.escola_id=td.escola_id AND b.id=tdp.professor_id)
       AND (td.professor_id<>tdp.professor_id OR (t.regime_docencia='monodocencia' AND td.professor_id IS DISTINCT FROM t.professor_titular_id))
       AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor')
       AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
         WHERE q.escola_id=td.escola_id AND q.turma_id=t.id AND q.disciplina_id=cm.disciplina_id AND hv.status='publicada' AND q.professor_id IS DISTINCT FROM pr.id)
       AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
         WHERE x.escola_id=td.escola_id AND x.turma_id=t.id AND xm.disciplina_id=cm.disciplina_id AND x.id<>td.id)
       AND (tdp.professor_id=pr.id OR (tdp.horarios IS NULL AND tdp.planejamento IS NULL AND tdp.syllabus_id IS NULL))
     UNION ALL
     SELECT DISTINCT 'skill',tdp.id,te.id,te.nome_completo,t.nome,dc.nome,NULL::jsonb
     FROM public.turma_disciplinas_professores tdp JOIN public.turmas t ON t.id=tdp.turma_id AND t.escola_id=tdp.escola_id
     JOIN public.professores pr ON pr.id=tdp.professor_id AND pr.escola_id=tdp.escola_id
     JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
     JOIN public.disciplinas_catalogo dc ON dc.id=tdp.disciplina_id AND dc.escola_id=tdp.escola_id
     WHERE tdp.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
       AND NOT EXISTS(SELECT 1 FROM public.teacher_skills sk WHERE sk.teacher_id=te.id AND sk.escola_id=p_escola_id AND sk.disciplina_id=dc.id)
   )
   SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.kind,c.professor,c.target),'[]'::jsonb) INTO v_rows
   FROM (SELECT * FROM candidates ORDER BY kind,professor,target LIMIT 100) c;
   RETURN jsonb_build_object('ok',true,'items',v_rows);
 END IF;
 IF p_action IS DISTINCT FROM 'repair' OR p_target IS NULL OR p_owner IS NULL THEN RAISE EXCEPTION 'TEACHER_REPAIR_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0));
 PERFORM public.horario_guard_row_lock(p_escola_id);
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_REPAIR_SCOPE' USING ERRCODE='40001'; END IF;
 IF p_kind='academic_mirror' THEN
   SELECT t.profile_id INTO STRICT v_profile FROM public.teachers t
   WHERE t.id=p_target AND t.escola_id=p_escola_id AND t.profile_id=p_owner FOR UPDATE;
   IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=v_profile AND p.deleted_at IS NULL)
   OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=v_profile AND eu.papel='professor')
   OR EXISTS(SELECT 1 FROM public.professores pr WHERE pr.escola_id=p_escola_id AND pr.profile_id=v_profile)
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   INSERT INTO public.professores(escola_id,profile_id) VALUES(p_escola_id,v_profile) RETURNING id INTO v_new;
 ELSIF p_kind='assignment' THEN
   SELECT td.turma_id,td.curso_matriz_id,cm.disciplina_id,td.professor_id
   INTO STRICT v_turma,v_matrix,v_subject,v_owner FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
   WHERE td.id=p_target AND td.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   FOR UPDATE OF td,t;
   SELECT tdp.professor_id INTO v_mirror FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=p_escola_id AND tdp.turma_id=v_turma AND tdp.disciplina_id=v_subject FOR UPDATE;
   IF ((v_owner=p_owner AND v_mirror IS NULL) OR (v_mirror=p_owner AND v_owner IS NULL)) IS DISTINCT FROM TRUE
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   IF NOT EXISTS(SELECT 1 FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
     JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
     JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor'
     WHERE pr.escola_id=p_escola_id AND pr.id=p_owner)
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   PERFORM public.assign_professor_turma_disciplina_atomic(p_escola_id,v_turma,v_matrix,p_owner,NULL,NULL);
   v_new:=p_target;
 ELSIF p_kind='conflict' THEN
   -- Explicit choice with a full compare-and-set. Never rewrite a published
   -- timetable, a second offering or another teacher's planning metadata.
   SELECT td.id td_id,td.turma_id,td.curso_matriz_id,cm.disciplina_id,
     td.professor_id direct_owner,tdp.professor_id mirror_owner,tdp.id mirror_id,
     t.professor_titular_id titular,t.regime_docencia regime,
     tdp.horarios,tdp.planejamento,tdp.syllabus_id
   INTO STRICT v_pair FROM public.turma_disciplinas td
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
   JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=td.escola_id AND tdp.turma_id=t.id AND tdp.disciplina_id=cm.disciplina_id
   WHERE td.id=p_target AND td.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   FOR UPDATE OF td,tdp,t;
   v_token:=jsonb_build_object('direct',v_pair.direct_owner,'mirror',v_pair.mirror_owner,'mirror_id',v_pair.mirror_id,
     'titular',v_pair.titular,'regime',v_pair.regime,'matrix',v_pair.curso_matriz_id);
   IF p_expected IS DISTINCT FROM v_token OR v_pair.direct_owner IS NULL OR v_pair.mirror_owner IS NULL
     OR NOT EXISTS(SELECT 1 FROM public.professores a WHERE a.escola_id=p_escola_id AND a.id=v_pair.direct_owner)
     OR NOT EXISTS(SELECT 1 FROM public.professores b WHERE b.escola_id=p_escola_id AND b.id=v_pair.mirror_owner)
     OR NOT (v_pair.direct_owner<>v_pair.mirror_owner OR (v_pair.regime='monodocencia' AND v_pair.direct_owner IS DISTINCT FROM v_pair.titular))
     OR NOT coalesce((v_pair.regime='monodocencia' AND p_owner=v_pair.titular) OR
       (v_pair.regime<>'monodocencia' AND p_owner IN(v_pair.direct_owner,v_pair.mirror_owner)),false)
     OR NOT EXISTS(SELECT 1 FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
       JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
       JOIN public.escola_users eu ON eu.escola_id=pr.escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor'
       WHERE pr.escola_id=p_escola_id AND pr.id=p_owner)
     OR EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
       WHERE x.escola_id=p_escola_id AND x.turma_id=v_pair.turma_id AND xm.disciplina_id=v_pair.disciplina_id AND x.id<>p_target)
     OR EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
       WHERE q.escola_id=p_escola_id AND q.turma_id=v_pair.turma_id AND q.disciplina_id=v_pair.disciplina_id AND hv.status='publicada' AND q.professor_id IS DISTINCT FROM p_owner)
     OR (v_pair.mirror_owner<>p_owner AND (v_pair.horarios IS NOT NULL OR v_pair.planejamento IS NOT NULL OR v_pair.syllabus_id IS NOT NULL))
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   -- Narrow reconciliation of the inconsistent pair; existing row IDs,
   -- triggers, audit and canonical assignment validation remain in force.
   UPDATE public.turma_disciplinas SET professor_id=p_owner WHERE id=p_target AND escola_id=p_escola_id AND professor_id IS DISTINCT FROM p_owner;
   UPDATE public.turma_disciplinas_professores SET professor_id=p_owner,updated_at=now()
   WHERE id=v_pair.mirror_id AND escola_id=p_escola_id AND professor_id IS DISTINCT FROM p_owner;
   PERFORM public.assign_professor_turma_disciplina_atomic(p_escola_id,v_pair.turma_id,v_pair.curso_matriz_id,p_owner,NULL,NULL);
   v_before:=v_token;v_new:=p_target;
 ELSIF p_kind='skill' THEN
   SELECT te.id,tdp.disciplina_id INTO STRICT v_teacher,v_subject FROM public.turma_disciplinas_professores tdp
   JOIN public.turmas t ON t.id=tdp.turma_id AND t.escola_id=tdp.escola_id
   JOIN public.professores pr ON pr.id=tdp.professor_id AND pr.escola_id=tdp.escola_id
   JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
   JOIN public.disciplinas_catalogo dc ON dc.id=tdp.disciplina_id AND dc.escola_id=tdp.escola_id
   WHERE tdp.id=p_target AND tdp.escola_id=p_escola_id AND te.id=p_owner
     AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   FOR UPDATE OF tdp,te,t;
   IF NOT EXISTS(SELECT 1 FROM public.teachers te JOIN public.profiles p ON p.user_id=te.profile_id AND p.deleted_at IS NULL
     JOIN public.escola_users eu ON eu.escola_id=te.escola_id AND eu.user_id=te.profile_id AND eu.papel='professor'
     WHERE te.escola_id=p_escola_id AND te.id=v_teacher)
   OR EXISTS(SELECT 1 FROM public.teacher_skills sk WHERE sk.teacher_id=v_teacher AND sk.disciplina_id=v_subject)
   THEN RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001'; END IF;
   INSERT INTO public.teacher_skills(escola_id,teacher_id,disciplina_id) VALUES(p_escola_id,v_teacher,v_subject) RETURNING id INTO v_new;
 ELSE RAISE EXCEPTION 'TEACHER_REPAIR_INVALID' USING ERRCODE='22023'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details,before,after)
 VALUES(p_escola_id,v_actor,'TEACHER_LINK_RECONCILED','teacher_repair',v_new::text,'admin',jsonb_build_object('kind',p_kind,'target',p_target,'owner',p_owner,'year',p_year),v_before,jsonb_build_object('owner',p_owner));
 RETURN jsonb_build_object('ok',true,'id',v_new);
EXCEPTION WHEN no_data_found OR too_many_rows OR unique_violation THEN
 RAISE EXCEPTION 'TEACHER_REPAIR_CHANGED' USING ERRCODE='40001';
END $teacher_repair$;
REVOKE ALL ON FUNCTION public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_teacher_repair_v1(uuid,uuid,text,text,uuid,uuid,jsonb) TO authenticated;

-- Read-only proposals for one exact open class. No assignment or reservation.
CREATE FUNCTION public.school_teacher_proposals_v1(p_escola_id uuid,p_year uuid,p_turma uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $proposals$
DECLARE v_turn text; v_regime text; v_titular uuid; v_items jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.horario_assert_writer(p_escola_id);
 SELECT t.turno,t.regime_docencia,t.professor_titular_id INTO v_turn,v_regime,v_titular
 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id
 AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE t.escola_id=p_escola_id AND t.id=p_turma AND y.id=p_year AND y.ativo AND y.arquivado_em IS NULL
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO';
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_SCOPE' USING ERRCODE='PT409'; END IF;
 WITH targets AS MATERIALIZED (
  SELECT td.curso_matriz_id,cm.disciplina_id,dc.nome,coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga
  FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
    AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
  JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
  WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma AND td.professor_id IS NULL
  AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas_professores x WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma AND x.disciplina_id=cm.disciplina_id)
  AND NOT EXISTS(SELECT 1 FROM public.turma_disciplinas x JOIN public.curso_matriz xm ON xm.id=x.curso_matriz_id AND xm.escola_id=x.escola_id
    WHERE x.escola_id=p_escola_id AND x.turma_id=p_turma AND xm.disciplina_id=cm.disciplina_id AND x.id<>td.id)
  -- Do not propose an ownership change over an existing timetable.
  AND NOT EXISTS(SELECT 1 FROM public.quadro_horarios q JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id
    WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma AND q.disciplina_id=cm.disciplina_id AND hv.status IN ('draft','publicada'))
 ), eligible AS MATERIALIZED (
  SELECT DISTINCT pr.id,pr.profile_id,te.nome_completo,te.carga_horaria_maxima,te.carga_lectiva_limite_minutos,
    sk.disciplina_id,pr.id IS NOT DISTINCT FROM v_titular AS titular
  FROM public.teachers te JOIN public.professores pr ON pr.escola_id=te.escola_id AND pr.profile_id=te.profile_id
  JOIN public.profiles p ON p.user_id=pr.profile_id AND p.deleted_at IS NULL
  JOIN public.teacher_skills sk ON sk.teacher_id=te.id AND sk.escola_id=te.escola_id
  JOIN targets d ON d.disciplina_id=sk.disciplina_id
  WHERE te.escola_id=p_escola_id
  AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor')
  AND (v_regime<>'monodocencia' OR pr.id=v_titular)
  AND EXISTS(SELECT 1 FROM unnest(te.turnos_disponiveis) shift
    WHERE lower(btrim(shift))=ANY(CASE upper(v_turn) WHEN 'M' THEN ARRAY['m','manhã','manha','matinal'] WHEN 'T' THEN ARRAY['t','tarde','vespertino'] WHEN 'N' THEN ARRAY['n','noite','noturno','nocturno'] ELSE ARRAY[]::text[] END))
 ), loads AS MATERIALIZED (
  SELECT ids.id,w.tempos,w.minutos FROM (SELECT DISTINCT id FROM eligible) ids
  CROSS JOIN LATERAL public.teacher_weekly_load_internal(p_escola_id,p_year,ids.id) w
 ), candidates AS (
  SELECT d.curso_matriz_id,e.id,e.profile_id,e.nome_completo,e.titular,l.tempos,l.minutos,
    e.carga_horaria_maxima,e.carga_lectiva_limite_minutos,
    CASE WHEN d.carga IS NULL OR d.carga<=0 THEN 'unknown'
      WHEN e.carga_lectiva_limite_minutos IS NOT NULL THEN
        CASE WHEN l.minutos IS NULL OR public.teacher_period_minutes(p_escola_id,p_turma) IS NULL THEN 'unknown'
          WHEN l.minutos+d.carga::bigint*public.teacher_period_minutes(p_escola_id,p_turma)>e.carga_lectiva_limite_minutos THEN 'above' ELSE 'within' END
      WHEN e.carga_horaria_maxima>0 THEN CASE WHEN l.tempos+d.carga>e.carga_horaria_maxima THEN 'above' ELSE 'within' END
      ELSE 'unknown' END AS capacity,
    EXISTS(SELECT 1 FROM public.professor_disponibilidade a WHERE a.escola_id=p_escola_id AND a.professor_id=e.id) AS has_time_restrictions
  FROM targets d JOIN eligible e ON e.disciplina_id=d.disciplina_id JOIN loads l ON l.id=e.id
 ), ranked AS (
  SELECT c.*,row_number() OVER(PARTITION BY c.curso_matriz_id ORDER BY c.titular DESC,
    CASE c.capacity WHEN 'within' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END,
    c.has_time_restrictions,c.tempos,c.id) AS pos FROM candidates c
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('matrixId',d.curso_matriz_id,'subject',d.nome,'weeklyPeriods',d.carga,
   'candidates',coalesce((SELECT jsonb_agg(jsonb_build_object('professorId',r.id,'profileId',r.profile_id,'name',r.nome_completo,
      'titular',r.titular,'assignedPeriods',r.tempos,'assignedMinutes',r.minutos,'limitPeriods',r.carga_horaria_maxima,
      'limitMinutes',r.carga_lectiva_limite_minutos,'capacity',r.capacity,'hasTimeRestrictions',r.has_time_restrictions) ORDER BY r.pos)
      FROM ranked r WHERE r.curso_matriz_id=d.curso_matriz_id AND r.pos<=3),'[]'::jsonb)) ORDER BY d.nome,d.curso_matriz_id),'[]'::jsonb)
 INTO v_items FROM targets d;
 RETURN jsonb_build_object('ok',true,'items',v_items,'turmaId',p_turma,'yearId',p_year);
END $proposals$;
REVOKE ALL ON FUNCTION public.school_teacher_proposals_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_teacher_proposals_v1(uuid,uuid,uuid) TO authenticated;

-- Confirmation revalidates the actual current suggestion under the existing
-- assignment/schedule locks and delegates all DML to the canonical writer.
-- PT409 represents a business conflict, not a retryable serialization failure.
-- PostgREST can automatically retry 40001 and hide a deterministic conflict.
CREATE FUNCTION public.school_teacher_confirm_proposal_v1(p_escola_id uuid,p_year uuid,p_turma uuid,p_matrix uuid,p_professor uuid)
RETURNS TABLE(mode text,disciplina_id uuid,professor_profile_id uuid,carga_atual integer,carga_maxima integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $confirm_proposal$
DECLARE v_plan jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.horario_assert_writer(p_escola_id);
 IF NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_escola_id::text,0)) THEN
   RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409';
 END IF;
 BEGIN
   PERFORM public.horario_guard_row_lock(p_escola_id);
 EXCEPTION WHEN serialization_failure THEN
   IF SQLERRM LIKE 'HORARIO_RETRY:%' THEN
     RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409';
   END IF;
   RAISE;
 END;
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
 PERFORM 1 FROM public.turmas t WHERE t.id=p_turma AND t.escola_id=p_escola_id AND t.session_id=p_year AND t.ano_letivo_id=p_year
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
 PERFORM 1 FROM public.teachers te JOIN public.professores pr ON pr.escola_id=te.escola_id AND pr.profile_id=te.profile_id
 WHERE pr.escola_id=p_escola_id AND pr.id=p_professor FOR SHARE OF te,pr;
 IF NOT FOUND THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
 v_plan:=public.school_teacher_proposals_v1(p_escola_id,p_year,p_turma);
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_plan->'items') item
   CROSS JOIN LATERAL jsonb_array_elements(item->'candidates') c
   WHERE item->>'matrixId'=p_matrix::text AND c->>'professorId'=p_professor::text)
 THEN RAISE EXCEPTION 'TEACHER_PROPOSAL_CHANGED' USING ERRCODE='PT409'; END IF;
 RETURN QUERY SELECT * FROM public.assign_professor_turma_disciplina_atomic(p_escola_id,p_turma,p_matrix,p_professor,NULL,NULL);
END $confirm_proposal$;
REVOKE ALL ON FUNCTION public.school_teacher_confirm_proposal_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_teacher_confirm_proposal_v1(uuid,uuid,uuid,uuid,uuid) TO authenticated;

-- One transaction-consistent, read-only planning snapshot. Existing versions
-- are protected, not editable by this generator.
CREATE FUNCTION public.school_timetable_planning_snapshot_v1(p_escola_id uuid,p_year uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $planning$
DECLARE v_year int; v_result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 THEN RAISE EXCEPTION 'PLANNING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 PERFORM public.horario_assert_writer(p_escola_id);
 -- Do not expose school-wide teacher availability to narrower operational roles.
 IF NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()
   AND lower(btrim(coalesce(eu.papel,eu.role))) IN ('admin','admin_escola','admin_financeiro','admin_secretaria','diretor'))
 AND NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=auth.uid() AND p.deleted_at IS NULL AND p.role IN ('super_admin','global_admin'))
 THEN RAISE EXCEPTION 'PLANNING_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT y.ano INTO v_year FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_escola_id AND y.ativo AND y.arquivado_em IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'PLANNING_SCOPE' USING ERRCODE='PT409'; END IF;
 IF (SELECT count(*) FROM public.turmas t WHERE t.escola_id=p_escola_id AND (t.session_id=p_year OR t.ano_letivo_id=p_year))>150
 OR (SELECT count(*) FROM public.horario_slots WHERE escola_id=p_escola_id)>500
 OR (SELECT count(*) FROM public.teachers WHERE escola_id=p_escola_id)>500
 OR (SELECT count(*) FROM public.turma_disciplinas td JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id WHERE td.escola_id=p_escola_id AND (t.session_id=p_year OR t.ano_letivo_id=p_year))>8000
 OR (SELECT count(*) FROM public.professor_disponibilidade WHERE escola_id=p_escola_id)>10000
 OR (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.escola_id=q.escola_id AND v.turma_id=q.turma_id JOIN public.turmas t ON t.id=v.turma_id AND t.escola_id=v.escola_id WHERE q.escola_id=p_escola_id AND v.status IN ('draft','publicada') AND (t.session_id=p_year OR t.ano_letivo_id=p_year))>40000
 THEN RAISE EXCEPTION 'PLANNING_LIMIT' USING ERRCODE='54000'; END IF;
 WITH classes AS MATERIALIZED (
  SELECT t.id,t.nome,t.turno,t.sala,t.regime_docencia,t.professor_titular_id,
   t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.session_id=p_year AND t.ano_letivo_id=p_year AND t.ano_letivo=v_year AS eligible
  FROM public.turmas t WHERE t.escola_id=p_escola_id AND (t.session_id=p_year OR t.ano_letivo_id=p_year)
 ), versions AS MATERIALIZED (
  SELECT v.id,v.turma_id,v.status FROM public.horario_versoes v JOIN classes t ON t.id=v.turma_id
  WHERE v.escola_id=p_escola_id AND v.status IN ('draft','publicada')
 ), needs AS MATERIALIZED (
  SELECT t.id turma_id,cm.disciplina_id,td.curso_matriz_id,dc.nome,
    coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal,0) carga,
    CASE WHEN NOT coalesce(ambiguous.value,false) AND td.professor_id IS NOT NULL AND td.professor_id=x.professor_id
     AND (t.regime_docencia<>'monodocencia' OR td.professor_id=t.professor_titular_id)
     THEN td.professor_id END professor_id,
    NOT coalesce(ambiguous.value,false) AND td.professor_id IS NULL AND x.professor_id IS NULL AND x.id IS NULL AS unassigned,coalesce(ambiguous.value,false) AS ambiguous
  FROM classes t JOIN public.turmas tu ON tu.id=t.id AND tu.escola_id=p_escola_id
  JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=p_escola_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola_id AND cm.ativo AND cm.curso_id=tu.curso_id AND cm.classe_id=tu.classe_id
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola_id AND cc.ano_letivo_id=p_year AND cc.status='published'
  JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=p_escola_id
  LEFT JOIN public.turma_disciplinas_professores x ON x.escola_id=p_escola_id AND x.turma_id=t.id AND x.disciplina_id=cm.disciplina_id
  CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM public.turma_disciplinas old JOIN public.curso_matriz m ON m.id=old.curso_matriz_id AND m.escola_id=p_escola_id
    WHERE old.escola_id=p_escola_id AND old.turma_id=t.id AND m.disciplina_id=cm.disciplina_id AND old.id<>td.id) AS value) ambiguous
  WHERE t.eligible AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
  AND NOT EXISTS(SELECT 1 FROM versions v WHERE v.turma_id=t.id)

 ), faculty AS MATERIALIZED (
  SELECT pr.id,te.id teacher_id,te.nome_completo nome,te.turnos_disponiveis,te.carga_horaria_maxima,te.carga_lectiva_limite_minutos,w.tempos,w.minutos
  FROM public.professores pr JOIN public.teachers te ON te.escola_id=pr.escola_id AND te.profile_id=pr.profile_id
  JOIN public.profiles pf ON pf.user_id=pr.profile_id AND pf.deleted_at IS NULL
  CROSS JOIN LATERAL public.teacher_weekly_load_internal(p_escola_id,p_year,pr.id) w
  WHERE pr.escola_id=p_escola_id AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=pr.profile_id AND eu.papel='professor')
 ), owner_links AS (
  SELECT td.turma_id,cm.disciplina_id,td.professor_id FROM public.turma_disciplinas td
  JOIN classes t ON t.id=td.turma_id JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
  WHERE td.escola_id=p_escola_id AND td.professor_id IS NOT NULL
  UNION
  SELECT x.turma_id,x.disciplina_id,x.professor_id FROM public.turma_disciplinas_professores x
  JOIN classes t ON t.id=x.turma_id WHERE x.escola_id=p_escola_id AND x.professor_id IS NOT NULL
 ), owners_by_subject AS MATERIALIZED (
  SELECT turma_id,disciplina_id,array_agg(professor_id ORDER BY professor_id) ids FROM owner_links GROUP BY 1,2
 ), reserved_rows AS MATERIALIZED (
  SELECT q.turma_id,q.slot_id,q.disciplina_id,
   ARRAY(SELECT DISTINCT id FROM unnest(coalesce(o.ids,ARRAY[]::uuid[])||ARRAY[q.professor_id]) id WHERE id IS NOT NULL ORDER BY id) professor_ids,
   ARRAY(SELECT DISTINCT id FROM unnest(ARRAY(SELECT r.id FROM public.salas r WHERE r.escola_id=p_escola_id AND r.nome=t.sala)||ARRAY[q.sala_id]) id WHERE id IS NOT NULL ORDER BY id) room_ids
  FROM public.quadro_horarios q JOIN versions v ON v.id=q.versao_id AND v.turma_id=q.turma_id
  JOIN classes t ON t.id=q.turma_id LEFT JOIN owners_by_subject o ON o.turma_id=q.turma_id AND o.disciplina_id=q.disciplina_id
  WHERE q.escola_id=p_escola_id
 ), reservations AS (
  SELECT r.turma_id,r.slot_id,r.disciplina_id,r.professor_ids[1] professor_id,r.room_ids[1] sala_id FROM reserved_rows r
  UNION ALL
  SELECT r.turma_id,r.slot_id,r.disciplina_id,p.id,NULL::uuid FROM reserved_rows r CROSS JOIN LATERAL unnest(r.professor_ids[2:]) p(id)
  UNION ALL
  SELECT r.turma_id,r.slot_id,r.disciplina_id,NULL::uuid,s.id FROM reserved_rows r CROSS JOIN LATERAL unnest(r.room_ids[2:]) s(id)
 )
 SELECT jsonb_build_object('ok',true,'yearId',p_year,
 'unknownTeacherLessons',(SELECT count(*) FROM reserved_rows WHERE cardinality(professor_ids)=0),
 'unknownRoomLessons',(SELECT count(*) FROM reserved_rows WHERE cardinality(room_ids)=0),
 'classes',(SELECT coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('protected',EXISTS(SELECT 1 FROM versions v WHERE v.turma_id=t.id)) ORDER BY t.id),'[]') FROM classes t),
 'needs',(SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.turma_id,n.disciplina_id),'[]') FROM needs n),
 'faculty',(SELECT coalesce(jsonb_agg(to_jsonb(f)||jsonb_build_object('skills',(SELECT coalesce(jsonb_agg(sk.disciplina_id ORDER BY sk.disciplina_id),'[]') FROM public.teacher_skills sk WHERE sk.escola_id=p_escola_id AND sk.teacher_id=f.teacher_id)) ORDER BY f.id),'[]') FROM faculty f),
 'slots',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',h.id,'day',h.dia_semana,'ordem',h.ordem,'start',h.inicio,'end',h.fim,'turno',h.turno_id,'is_intervalo',coalesce(h.is_intervalo,false)) ORDER BY h.dia_semana,h.ordem,h.id),'[]') FROM public.horario_slots h WHERE h.escola_id=p_escola_id),
 'rooms',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.nome) ORDER BY r.id),'[]') FROM public.salas r WHERE r.escola_id=p_escola_id),
 'availability',(SELECT coalesce(jsonb_agg(jsonb_build_object('professor_id',a.professor_id,'dia_semana',a.dia_semana,'periodo_inicio',a.periodo_inicio,'periodo_fim',a.periodo_fim,'tipo',a.tipo) ORDER BY a.professor_id,a.dia_semana,a.periodo_inicio),'[]') FROM public.professor_disponibilidade a JOIN faculty f ON f.id=a.professor_id WHERE a.escola_id=p_escola_id),
 'occupied',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.turma_id,q.slot_id,q.professor_id,q.sala_id),'[]') FROM reservations q)
 ) INTO v_result;
 RETURN v_result;
END $planning$;
REVOKE ALL ON FUNCTION public.school_timetable_planning_snapshot_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.school_timetable_planning_snapshot_v1(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION klasse_private.school_operational_readiness_core(p_escola_id uuid, p_ano_letivo integer, p_include_resolution boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_escola record;
  v_ano_letivo_id uuid;
  v_ano_letivo integer;
  v_ano_ativo boolean := false;
  v_periodos_count integer := 0;
  v_periodos_overlap boolean := false;
  v_periodos_peso_total integer := 0;
  v_periodos_trava_invalid boolean := false;
  v_periodos_ok boolean := false;
  v_avaliacao_ok boolean := false;
  v_cursos_count integer := 0;
  v_cursos_ok boolean := false;
  v_curriculo_published_ok boolean := false;
  v_turmas_count integer := 0;
  v_turmas_sem_disciplinas integer := 0;
  v_turmas_ok boolean := false;
  v_iban_ok boolean := false;
  v_precos_count integer := 0;
  v_precos_ok boolean := false;
  v_financeiro_config_ok boolean := false;
  v_admin_count integer := 0;
  v_admin_ok boolean := false;
  v_professores_count integer := 0;
  v_professores_ok boolean := false;
  v_professor_consistency_high integer := 0;
  v_teacher_checks jsonb := '[]'::jsonb;
  v_teacher_targets jsonb := '[]'::jsonb;
  v_teacher_unassigned integer := 0;
  v_teacher_conflicting integer := 0;
  v_teacher_mirror_pending integer:=0;
  v_assessment_realization_pending integer:=0;
  v_academic_followups jsonb:='[]'::jsonb;
  v_professor_consistency_ok boolean := false;
  v_horario_required_disciplinas integer := 0;
  v_horario_required_turmas integer := 0;
  v_slots_count integer := 0;
  v_horario_targets jsonb:='[]'::jsonb;
  v_turnos_missing integer:=0;
  v_slots_ok boolean := false;
  v_turmas_publicadas integer := 0;
  v_horarios_publicados_ok boolean := false;
  v_school_status_ok boolean := false;
  v_onboarding_setup_ok boolean := false;
  v_aluno_portal_ok boolean := false;
  v_admin_portal_ok boolean := false;
  v_professor_portal_ok boolean := false;
  v_academico_ok boolean := false;
  v_financeiro_ok boolean := false;
  v_equipe_ok boolean := false;
  v_horarios_ok boolean := false;
  v_portais_ok boolean := false;
  v_operational_ok boolean := false;
  v_matriculas_count integer := 0;
  v_blockers jsonb := '[]'::jsonb;
  v_price_missing integer := 0;
  v_price_targets jsonb := '[]'::jsonb;
  v_curriculum_targets jsonb := '[]'::jsonb;
  v_calendar_snapshot jsonb;
  v_calendar_scope_invalid boolean := false;
  v_med_profiles_missing integer := 0;
  v_med_profile_targets jsonb := '[]'::jsonb;
  v_zero_review integer := 0;
  v_finance_start_pending integer := 0;
  v_finance_start_targets jsonb := '[]'::jsonb;
  v_rooms_pending integer := 0;
  v_curriculum_pending integer := 0;
BEGIN
  SELECT
    e.id,
    e.status,
    e.onboarding_finalizado,
    e.needs_academic_setup,
    e.aluno_portal_enabled,
    e.dados_pagamento
  INTO v_escola
  FROM public.escolas e
  WHERE e.id = p_escola_id
  LIMIT 1;

  IF v_escola.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'school_not_found');
  END IF;

  IF p_ano_letivo IS NOT NULL THEN
    SELECT id, ano, ativo
      INTO v_ano_letivo_id, v_ano_letivo, v_ano_ativo
    FROM public.anos_letivos
    WHERE escola_id = p_escola_id
      AND ano = p_ano_letivo
    ORDER BY created_at DESC
    LIMIT 1;
  ELSE
    SELECT id, ano, ativo
      INTO v_ano_letivo_id, v_ano_letivo, v_ano_ativo
    FROM public.anos_letivos
    WHERE escola_id = p_escola_id
      AND ativo = true
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;

  v_school_status_ok := coalesce(v_escola.status, '') NOT IN ('suspensa', 'excluida');
  v_onboarding_setup_ok := coalesce(v_escola.onboarding_finalizado, false) AND coalesce(v_escola.needs_academic_setup, true) = false;
  v_aluno_portal_ok := coalesce(v_escola.aluno_portal_enabled, false);
  v_iban_ok := nullif(trim(coalesce(v_escola.dados_pagamento->>'iban', '')), '') IS NOT NULL;

  IF v_ano_letivo_id IS NOT NULL THEN
    SELECT count(*)::int
      INTO v_periodos_count
    FROM public.periodos_letivos
    WHERE escola_id = p_escola_id
      AND ano_letivo_id = v_ano_letivo_id;

    SELECT EXISTS (
      SELECT 1
      FROM public.periodos_letivos p1
      JOIN public.periodos_letivos p2
        ON p1.id < p2.id
       AND p1.escola_id = p_escola_id
       AND p2.escola_id = p_escola_id
       AND p1.ano_letivo_id = v_ano_letivo_id
       AND p2.ano_letivo_id = v_ano_letivo_id
       AND p1.offering_id IS NOT DISTINCT FROM p2.offering_id
       AND daterange(p1.data_inicio, p1.data_fim, '[]') && daterange(p2.data_inicio, p2.data_fim, '[]')
    ) INTO v_periodos_overlap;

    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM public.periodos_letivos p
      WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_ano_letivo_id
      GROUP BY p.offering_id HAVING coalesce(sum(p.peso),0) NOT IN (0,100)
    ) THEN -1 ELSE 100 END INTO v_periodos_peso_total;

    SELECT EXISTS (
      SELECT 1
      FROM public.periodos_letivos pl
      WHERE pl.escola_id = p_escola_id
        AND pl.ano_letivo_id = v_ano_letivo_id
        AND pl.trava_notas_em IS NOT NULL
        AND (pl.trava_notas_em AT TIME ZONE 'Africa/Luanda')::date < pl.data_fim
    ) INTO v_periodos_trava_invalid;

    v_calendar_scope_invalid := EXISTS (
      SELECT 1 FROM public.periodos_letivos p WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_ano_letivo_id AND p.offering_id IS NOT NULL
      AND (v_ano_letivo>=2026 OR NOT EXISTS (SELECT 1 FROM public.school_education_offerings o WHERE o.id=p.offering_id AND o.escola_id=p_escola_id AND o.status='active'))
    );
    v_periodos_ok := v_periodos_count > 0
      AND NOT v_calendar_scope_invalid
      AND (v_ano_letivo<2026 OR v_periodos_count=3)
      AND NOT v_periodos_overlap
      AND (v_periodos_peso_total IN (0, 100))
      AND NOT v_periodos_trava_invalid;

    SELECT EXISTS (
      SELECT 1
      FROM public.configuracoes_escola
      WHERE escola_id = p_escola_id
        AND modelo_avaliacao IS NOT NULL
    ) INTO v_avaliacao_ok;

    SELECT count(*)::int
      INTO v_cursos_count
    FROM public.cursos
    WHERE escola_id = p_escola_id;

    v_cursos_ok := v_cursos_count > 0;

    SELECT EXISTS (
      SELECT 1
      FROM public.curso_curriculos
      WHERE escola_id = p_escola_id
        AND ano_letivo_id = v_ano_letivo_id
        AND status = 'published'
    ) INTO v_curriculo_published_ok;

    SELECT count(*)::int
      INTO v_turmas_count
    FROM public.turmas
    WHERE escola_id = p_escola_id
      AND ano_letivo = v_ano_letivo;

    SELECT count(*)::int
      INTO v_turmas_sem_disciplinas
    FROM public.turmas t
    WHERE t.escola_id = p_escola_id
      AND t.ano_letivo = v_ano_letivo
      AND NOT EXISTS (
        SELECT 1
        FROM public.turma_disciplinas td
        WHERE td.escola_id = t.escola_id
          AND td.turma_id = t.id
      );

    v_turmas_ok := v_turmas_count > 0 AND v_turmas_sem_disciplinas = 0;

    SELECT count(*)::int
      INTO v_precos_count
    FROM public.financeiro_tabelas ft
    WHERE ft.escola_id = p_escola_id
      AND ft.ano_letivo = v_ano_letivo
      AND ft.dia_vencimento BETWEEN 1 AND 31
      AND (ft.valor_matricula IS NOT NULL OR ft.valor_mensalidade IS NOT NULL);

    v_precos_ok := v_precos_count > 0;


  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.configuracoes_financeiro cf
    WHERE cf.escola_id = p_escola_id
      AND cf.dia_vencimento_padrao BETWEEN 1 AND 31
  ) INTO v_financeiro_config_ok;

  SELECT count(*)::int
    INTO v_admin_count
  FROM public.escola_users eu
  WHERE eu.escola_id = p_escola_id
    AND coalesce(eu.papel, eu.role, '') IN ('admin_escola', 'admin', 'staff_admin', 'admin_financeiro');

  v_admin_ok := v_admin_count > 0;

  SELECT count(*)::int
    INTO v_professores_count
  FROM public.professores p
  WHERE p.escola_id = p_escola_id;

  v_professores_ok := v_professores_count > 0;

  SELECT count(*)::int
    INTO v_matriculas_count
  FROM public.matriculas m
  WHERE m.escola_id = p_escola_id;

  SELECT COALESCE(sum(total)::int, 0),
    CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object('key',check_key,'count',total)
      ORDER BY check_key) FILTER(WHERE total>0),'[]'::jsonb) ELSE '[]'::jsonb END
    INTO v_professor_consistency_high,v_teacher_checks
  FROM public.check_professor_operational_consistency(p_escola_id, 20)
  WHERE severity = 'high';

  v_professor_consistency_ok := v_professores_ok AND v_professor_consistency_high = 0;
  IF v_ano_letivo_id IS NOT NULL AND v_ano_ativo THEN
    WITH scoped AS MATERIALIZED (
      SELECT t.id turma_id,t.nome turma_nome,cm.disciplina_id,td.curso_matriz_id,t.regime_docencia,t.professor_titular_id,td.professor_id
      FROM public.turmas t JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
        AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo IS TRUE
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id
        AND cc.curso_id=t.curso_id AND cc.classe_id=t.classe_id AND cc.ano_letivo_id=v_ano_letivo_id AND cc.status='published'
      WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
        AND t.session_id=v_ano_letivo_id AND t.ano_letivo_id=v_ano_letivo_id
        AND t.status_fecho='ABERTO' AND t.status_validacao='ativo'
        AND coalesce(td.entra_no_horario,cm.entra_no_horario,true) AND coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal,0)>0
    ), pairs AS (
      SELECT DISTINCT turma_id,disciplina_id FROM scoped
    ), owners AS (
      SELECT p.turma_id,p.disciplina_id,td.professor_id
      FROM pairs p JOIN public.turma_disciplinas td ON td.escola_id=p_escola_id AND td.turma_id=p.turma_id
      JOIN public.curso_matriz cm ON cm.escola_id=td.escola_id AND cm.id=td.curso_matriz_id AND cm.disciplina_id=p.disciplina_id
      WHERE td.professor_id IS NOT NULL
      UNION
      SELECT p.turma_id,p.disciplina_id,x.professor_id FROM pairs p
      JOIN public.turma_disciplinas_professores x ON x.escola_id=p_escola_id AND x.turma_id=p.turma_id AND x.disciplina_id=p.disciplina_id
      WHERE x.professor_id IS NOT NULL
    ), direct_counts AS (
      SELECT sc.turma_id,sc.disciplina_id,count(*) FILTER(WHERE d.professor_id IS NOT NULL) AS direct_count
      FROM scoped sc JOIN public.turma_disciplinas d ON d.escola_id=p_escola_id AND d.turma_id=sc.turma_id AND d.curso_matriz_id=sc.curso_matriz_id
      GROUP BY sc.turma_id,sc.disciplina_id
    ), mirror_counts AS (
      SELECT x.turma_id,x.disciplina_id,count(*) FILTER(WHERE x.professor_id IS NOT NULL) AS mirror_count
      FROM public.turma_disciplinas_professores x JOIN pairs p USING(turma_id,disciplina_id)
      WHERE x.escola_id=p_escola_id GROUP BY x.turma_id,x.disciplina_id
    ), titular_conflicts AS (
      SELECT turma_id,disciplina_id,bool_or(regime_docencia='monodocencia' AND professor_id IS DISTINCT FROM professor_titular_id) AS diverges
      FROM scoped GROUP BY turma_id,disciplina_id
    ), owner_counts AS (
      SELECT turma_id,disciplina_id,count(*) AS owners FROM owners GROUP BY turma_id,disciplina_id
    ), states AS (
      SELECT p.turma_id,p.disciplina_id,coalesce(o.owners,0) owners,coalesce(d.direct_count,0) direct_count,coalesce(m.mirror_count,0) mirror_count,coalesce(tc.diverges,false) titular_diverges
      FROM pairs p LEFT JOIN owner_counts o USING(turma_id,disciplina_id)
      LEFT JOIN direct_counts d USING(turma_id,disciplina_id) LEFT JOIN mirror_counts m USING(turma_id,disciplina_id) LEFT JOIN titular_conflicts tc USING(turma_id,disciplina_id)
    ), grouped AS (
      SELECT st.turma_id,count(*) FILTER(WHERE st.owners=0)::int missing,
        count(*) FILTER(WHERE st.owners>1 OR st.titular_diverges)::int conflicts,
        count(*) FILTER(WHERE st.owners=1 AND (st.direct_count<>1 OR st.mirror_count<>1))::int mirrors
      FROM states st GROUP BY st.turma_id HAVING bool_or(st.owners<>1 OR st.direct_count<>1 OR st.mirror_count<>1 OR st.titular_diverges)
    )
    SELECT coalesce(sum(g.missing),0)::int,coalesce(sum(g.conflicts),0)::int,coalesce(sum(g.mirrors),0)::int,
      CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
        'id',g.turma_id,'nome',t.nome,'missing',g.missing,'conflicts',g.conflicts,'mirrors',g.mirrors
      ) ORDER BY t.nome,g.turma_id),'[]'::jsonb) ELSE '[]'::jsonb END
    INTO v_teacher_unassigned,v_teacher_conflicting,v_teacher_mirror_pending,v_teacher_targets
    FROM grouped g JOIN public.turmas t ON t.id=g.turma_id AND t.escola_id=p_escola_id;
  END IF;


  SELECT count(*)::int
    INTO v_slots_count
  FROM public.horario_slots hs
  WHERE hs.escola_id = p_escola_id;

  -- One exact session-scoped projection for both readiness and resolution.
  -- Existing drafts and published versions are never modified by this read.
  IF v_ano_letivo_id IS NOT NULL AND v_ano_ativo THEN
    WITH required AS MATERIALIZED (
      SELECT t.id,t.nome,t.turno,count(*)::int AS disciplines,
        CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END turno_id
      FROM public.turmas t
      JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
      LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
      WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
        AND t.session_id=v_ano_letivo_id AND t.ano_letivo_id=v_ano_letivo_id
        AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
        AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
        AND coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal,0)>0
      GROUP BY t.id,t.nome,t.turno
    ), version_state AS (
      SELECT hv.turma_id,
        bool_or(hv.status='publicada') AS published_exists,
        bool_or(hv.status='draft') AS draft_exists,
        bool_or(hv.status='publicada' AND EXISTS(
          SELECT 1 FROM public.quadro_horarios qh WHERE qh.escola_id=hv.escola_id
            AND qh.turma_id=hv.turma_id AND qh.versao_id=hv.id
        )) AS published_valid
      FROM public.horario_versoes hv JOIN required r ON r.id=hv.turma_id
      WHERE hv.escola_id=p_escola_id AND hv.status IN ('publicada','draft')
      GROUP BY hv.turma_id
    ), slots AS (
      SELECT hs.turno_id FROM public.horario_slots hs
      WHERE hs.escola_id=p_escola_id AND hs.dia_semana BETWEEN 1 AND 5
        AND NOT coalesce(hs.is_intervalo,false) AND hs.inicio<hs.fim
      GROUP BY hs.turno_id
    ), projected AS (
      SELECT r.*,coalesce(v.published_valid,false) published_valid,
        coalesce(v.published_exists,false) published_exists,coalesce(v.draft_exists,false) draft_exists,
        sl.turno_id IS NOT NULL AS slots_ok
      FROM required r LEFT JOIN version_state v ON v.turma_id=r.id LEFT JOIN slots sl ON sl.turno_id=r.turno_id
    )
    SELECT coalesce(sum(disciplines),0)::int,count(*)::int,count(*) FILTER(WHERE published_valid)::int,
      count(DISTINCT coalesce(turno_id,'unknown')) FILTER(WHERE NOT slots_ok)::int,
      CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
        'id',id,'nome',nome,'turno',turno,'disciplinas',disciplines,
        'status',CASE WHEN published_valid THEN 'publicado' WHEN published_exists THEN 'publicacao_por_rever' WHEN draft_exists THEN 'rascunho' ELSE 'sem_horario' END,
        'slots_ok',slots_ok
      ) ORDER BY nome,id) FILTER(WHERE NOT published_valid OR NOT slots_ok),'[]'::jsonb) ELSE '[]'::jsonb END
    INTO v_horario_required_disciplinas,v_horario_required_turmas,v_turmas_publicadas,v_turnos_missing,v_horario_targets
    FROM projected;

  END IF;
  v_slots_ok:=v_horario_required_turmas=0 OR v_turnos_missing=0;

  v_horarios_publicados_ok := v_horario_required_turmas = 0 OR v_turmas_publicadas = v_horario_required_turmas;

  v_admin_portal_ok := v_school_status_ok AND v_admin_ok AND v_onboarding_setup_ok;
  v_professor_portal_ok := v_school_status_ok AND v_professor_consistency_ok;

  v_academico_ok := v_ano_letivo_id IS NOT NULL
    AND v_ano_ativo
    AND v_periodos_ok
    AND v_avaliacao_ok
    AND v_cursos_ok
    AND v_curriculo_published_ok
    AND v_turmas_ok;

  IF v_ano_letivo_id IS NOT NULL THEN
    -- Resolve price once per distinct offer, not once per pupil. A zero
    -- price without explicit intent is a review, never a debt or an exemption.
    WITH offers AS (
      SELECT DISTINCT t.curso_id, t.classe_id
      FROM public.turmas t
      WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
    ), resolved AS (
      SELECT o.curso_id AS offer_course, o.classe_id AS offer_class, f.*,
        (f.id IS NULL OR f.valor_mensalidade IS NULL OR f.valor_mensalidade < 0) AS missing_amount,
        (f.id IS NULL OR f.dia_vencimento IS NULL OR f.dia_vencimento NOT BETWEEN 1 AND 31) AS missing_due
      FROM offers o
      LEFT JOIN LATERAL public.financeiro_resolver_preco_v1(p_escola_id,v_ano_letivo,o.curso_id,o.classe_id) f ON true
    ), classified AS (
      SELECT r.*, CASE WHEN missing_amount OR missing_due THEN 'preco'
        WHEN valor_mensalidade=0 AND NOT coalesce(propina_zero_confirmada,false) THEN 'gratuidade'
        ELSE NULL END AS reason
      FROM resolved r
    )
    SELECT count(*) FILTER (WHERE reason='preco'),
           count(*) FILTER (WHERE reason='gratuidade'),
           CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
             'curso_id',r.offer_course,'classe_id',r.offer_class,
             'curso_nome',c.nome,'classe_nome',cl.nome,
             'reason',r.reason,'missing_amount',r.missing_amount,'missing_due',r.missing_due,
             'rule',CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object(
               'id',r.id,'curso_id',r.curso_id,'classe_id',r.classe_id,
               'valor_mensalidade',r.valor_mensalidade,'valor_matricula',r.valor_matricula,
               'valor_confirmacao',r.valor_confirmacao,'dia_vencimento',r.dia_vencimento,
               'multa_atraso_percentual',r.multa_atraso_percentual,
               'propina_zero_confirmada',r.propina_zero_confirmada,'updated_at',r.updated_at
             ) END
           ) ORDER BY c.nome,cl.nome,r.offer_course,r.offer_class) FILTER (WHERE r.reason IS NOT NULL),'[]'::jsonb)
           ELSE '[]'::jsonb END
    INTO v_price_missing,v_zero_review,v_price_targets
    FROM classified r
    LEFT JOIN public.cursos c ON p_include_resolution AND c.escola_id=p_escola_id AND c.id=r.offer_course
    LEFT JOIN public.classes cl ON p_include_resolution AND cl.escola_id=p_escola_id AND cl.id=r.offer_class;

    -- Count exactly the same pending enrolments in summary and contextual
    -- views. Do not disclose pupil identities or re-read the entire catalogue.
    WITH pending AS (
      SELECT t.curso_id,t.classe_id,count(*)::int AS pending_count
      FROM public.matriculas m
      LEFT JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
        AND t.session_id=v_ano_letivo_id AND m.session_id=v_ano_letivo_id
      WHERE m.escola_id=p_escola_id AND m.ano_letivo=v_ano_letivo AND m.ativo IS TRUE
        AND m.import_id IS NOT NULL AND m.data_inicio_financeiro IS NULL
      GROUP BY t.curso_id,t.classe_id
    )
    SELECT coalesce(sum(o.pending_count),0)::int,
      CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
        'curso_id',o.curso_id,'classe_id',o.classe_id,
        'curso_nome',c.nome,'classe_nome',cl.nome,'pending_count',o.pending_count,
        'tabela_id',CASE WHEN (f.curso_id=o.curso_id OR f.curso_id IS NULL) AND (f.classe_id IS NULL OR f.curso_id=o.curso_id AND f.classe_id=o.classe_id)
          AND (f.valor_mensalidade>0 OR (f.valor_mensalidade=0 AND f.propina_zero_confirmada)) AND f.dia_vencimento BETWEEN 1 AND 31 THEN f.id END,
        'valor_mensalidade',CASE WHEN (f.curso_id=o.curso_id OR f.curso_id IS NULL) AND (f.classe_id IS NULL OR f.curso_id=o.curso_id AND f.classe_id=o.classe_id)
          AND (f.valor_mensalidade>0 OR (f.valor_mensalidade=0 AND f.propina_zero_confirmada)) AND f.dia_vencimento BETWEEN 1 AND 31 THEN f.valor_mensalidade END,
        'reason',CASE WHEN o.curso_id IS NULL OR o.classe_id IS NULL THEN 'scope_missing'
          WHEN f.id IS NULL OR f.valor_mensalidade IS NULL OR f.valor_mensalidade<0 OR (f.valor_mensalidade=0 AND NOT coalesce(f.propina_zero_confirmada,false))
            OR f.dia_vencimento IS NULL OR f.dia_vencimento NOT BETWEEN 1 AND 31 THEN 'price_review'
          WHEN f.classe_id IS NOT NULL AND f.curso_id IS NULL THEN 'inherited_price'
          ELSE NULL END
      ) ORDER BY c.nome,cl.nome,o.curso_id,o.classe_id),'[]'::jsonb) ELSE '[]'::jsonb END
    INTO v_finance_start_pending,v_finance_start_targets
    FROM pending o
    LEFT JOIN public.cursos c ON p_include_resolution AND c.escola_id=p_escola_id AND c.id=o.curso_id
    LEFT JOIN public.classes cl ON p_include_resolution AND cl.escola_id=p_escola_id AND cl.id=o.classe_id
    LEFT JOIN LATERAL public.financeiro_resolver_preco_v1(p_escola_id,v_ano_letivo,o.curso_id,o.classe_id) f
      ON p_include_resolution AND o.curso_id IS NOT NULL AND o.classe_id IS NOT NULL;

    SELECT count(*) INTO v_rooms_pending
    FROM public.turmas t
    WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
      AND nullif(btrim(t.sala),'') IS NULL;

    WITH missing AS (
      SELECT t.curso_id,t.classe_id,count(*)::int AS turmas_count
      FROM public.turmas t
      WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo
        AND NOT EXISTS (
          SELECT 1 FROM public.curso_curriculos cc
          WHERE cc.escola_id=t.escola_id AND cc.ano_letivo_id=v_ano_letivo_id
            AND cc.curso_id=t.curso_id AND cc.classe_id=t.classe_id AND cc.status='published'
        )
      GROUP BY t.curso_id,t.classe_id
    )
    SELECT coalesce(sum(o.turmas_count),0)::int,
      CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
        'curso_id',o.curso_id,'classe_id',o.classe_id,'curso_nome',c.nome,'classe_nome',cl.nome,
        'turmas_count',o.turmas_count,'draft_version',draft.version
      ) ORDER BY c.nome,cl.nome,o.curso_id,o.classe_id),'[]'::jsonb) ELSE '[]'::jsonb END
    INTO v_curriculum_pending,v_curriculum_targets
    FROM missing o
    LEFT JOIN public.cursos c ON p_include_resolution AND c.escola_id=p_escola_id AND c.id=o.curso_id
    LEFT JOIN public.classes cl ON p_include_resolution AND cl.escola_id=p_escola_id AND cl.id=o.classe_id
    LEFT JOIN LATERAL (
      SELECT cc.version FROM public.curso_curriculos cc
      WHERE p_include_resolution AND cc.escola_id=p_escola_id AND cc.ano_letivo_id=v_ano_letivo_id
        AND cc.curso_id=o.curso_id AND cc.classe_id=o.classe_id AND cc.status='draft'
      ORDER BY cc.version DESC LIMIT 1
    ) draft ON true;

    IF v_ano_letivo>=2026 THEN
      WITH course_scope AS (
        SELECT DISTINCT t.curso_id FROM public.turmas t
        WHERE t.escola_id=p_escola_id AND t.ano_letivo=v_ano_letivo AND t.curso_id IS NOT NULL
        UNION SELECT o.course_id FROM public.school_education_offerings o
        WHERE o.escola_id=p_escola_id AND o.status='active' AND o.course_id IS NOT NULL
      ), candidates AS (
        SELECT c.curso_id,o.id AS offering_id,o.education_subsystem,
          count(o.id) OVER(PARTITION BY c.curso_id) AS offering_count,
          t.id AS profile_id,t.nome AS profile_name,t.versao_documento,t.fonte_referencia,t.fonte_documento_url
        FROM course_scope c
        LEFT JOIN public.school_education_offerings o ON o.escola_id=p_escola_id AND o.course_id=c.curso_id AND o.status='active'
        LEFT JOIN public.school_offering_med_year_profiles m ON m.escola_id=p_escola_id AND m.offering_id=o.id AND m.ano_letivo_id=v_ano_letivo_id
        LEFT JOIN public.calendario_templates t ON t.id=m.calendar_profile_id AND t.ano_base=v_ano_letivo
          AND t.calendario_canonico_ano=v_ano_letivo AND t.subsistema=o.education_subsystem AND t.is_oficial AND t.estado='PUBLICADO'
          AND EXISTS(SELECT 1 FROM public.calendarios_oficiais_anos ca
            JOIN public.anos_letivos y ON y.id=v_ano_letivo_id AND y.escola_id=p_escola_id
            WHERE ca.ano_base=v_ano_letivo AND ca.estado='PUBLICADO'
              AND ca.versao_documento=t.versao_documento AND ca.data_inicio=t.data_inicio AND ca.data_fim=t.data_fim
              AND y.data_inicio=ca.data_inicio AND y.data_fim=ca.data_fim)
      ), classified AS (
        SELECT DISTINCT ON (curso_id) *, CASE
          WHEN offering_count=0 THEN 'OFFERING_MISSING'
          WHEN offering_count<>1 THEN 'OFFERING_AMBIGUOUS'
          WHEN profile_id IS NULL THEN 'OFFICIAL_PROFILE_MISSING_OR_INVALID'
          ELSE NULL END AS issue
        FROM candidates ORDER BY curso_id,offering_id
      )
      SELECT count(*) FILTER(WHERE r.issue IS NOT NULL),
        CASE WHEN p_include_resolution THEN coalesce(jsonb_agg(jsonb_build_object(
          'curso_id',r.curso_id,'curso_nome',c.nome,'offering_id',CASE WHEN r.offering_count=1 THEN r.offering_id END,
          'subsistema',CASE WHEN r.offering_count=1 THEN r.education_subsystem END,
          'profile_id',CASE WHEN r.issue IS NULL THEN r.profile_id END,
          'profile_name',CASE WHEN r.issue IS NULL THEN r.profile_name END,
          'source_version',CASE WHEN r.issue IS NULL THEN r.versao_documento END,
          'source_reference',CASE WHEN r.issue IS NULL THEN r.fonte_referencia END,
          'source_url',CASE WHEN r.issue IS NULL THEN r.fonte_documento_url END,
          'issue',r.issue,
          'grade_deadlines',CASE WHEN r.issue IS NULL THEN coalesce((
            SELECT jsonb_agg(jsonb_build_object('period_id',p.id,'numero',p.numero,
              'data_inicio',p.data_inicio,'data_fim',p.data_fim,
              'trava_notas_em',p.trava_notas_em,'prazo_efectivo_em',public.academic_grade_deadline(p.data_fim,p.trava_notas_em),
              'source_item_id',pi.id,'source_version',r.versao_documento,'authority','shared_term') ORDER BY p.numero,p.id)
            FROM public.periodos_letivos p
            JOIN public.calendario_templates st ON st.id=p.source_template_id
            JOIN public.calendario_template_items si ON si.id=p.source_item_id AND si.template_id=st.id
            JOIN public.calendario_template_items pi ON pi.template_id=r.profile_id AND pi.tipo::text='PERIODO_LETIVO' AND pi.numero=p.numero
            JOIN public.calendarios_oficiais_anos ca ON ca.ano_base=v_ano_letivo AND ca.estado='PUBLICADO'
            WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_ano_letivo_id AND p.offering_id IS NULL
              AND p.tipo::text='TRIMESTRE' AND p.numero BETWEEN 1 AND 3
              AND st.is_oficial AND st.estado='PUBLICADO' AND st.ano_base=v_ano_letivo AND st.calendario_canonico_ano=v_ano_letivo
              AND st.versao_documento=r.versao_documento AND st.data_inicio=ca.data_inicio AND st.data_fim=ca.data_fim
              AND p.source_version=r.versao_documento AND si.tipo::text='PERIODO_LETIVO' AND si.numero=p.numero
              AND si.data_inicio=p.data_inicio AND si.data_fim=p.data_fim AND si.peso IS NOT DISTINCT FROM p.peso
              AND pi.data_inicio=p.data_inicio AND pi.data_fim=p.data_fim AND pi.peso IS NOT DISTINCT FROM p.peso
              AND (SELECT count(*) FROM public.calendario_template_items z WHERE z.template_id=r.profile_id AND z.tipo::text='PERIODO_LETIVO' AND z.numero=p.numero)=1
              AND (SELECT count(*) FROM public.periodos_letivos z WHERE z.escola_id=p_escola_id AND z.ano_letivo_id=v_ano_letivo_id AND z.offering_id IS NULL AND z.tipo::text='TRIMESTRE' AND z.numero=p.numero)=1
          ),'[]'::jsonb) ELSE '[]'::jsonb END,
          'activities',CASE WHEN r.issue IS NULL THEN coalesce((SELECT jsonb_agg(jsonb_build_object(
            'id',i.id,'tipo',i.tipo,'nome',i.nome,'numero',i.numero,'data_inicio',i.data_inicio,'data_fim',i.data_fim,
            'grade_codes',i.grade_codes,'education_subsystems',i.education_subsystems,'education_levels',i.education_levels,
            'cycles',i.cycles,'course_types',i.course_types,'applies_to_all_offerings',i.applies_to_all_offerings
          ) ORDER BY i.data_inicio,i.id) FROM public.calendario_template_items i
          WHERE i.template_id=r.profile_id AND i.tipo::text IN (
            'PROVA_TRIMESTRAL','EXAME_ORAL','EXAME_ESCRITO','EXAME_NACIONAL','EXAME_EXTRAORDINARIO',
            'CONSELHO_CLASSE','PUBLICACAO_PAUTA','ENCERRAMENTO_ANO_LETIVO'
          )), '[]'::jsonb) ELSE '[]'::jsonb END
        ) ORDER BY c.nome,r.curso_id),'[]'::jsonb) ELSE '[]'::jsonb END
      INTO v_med_profiles_missing,v_med_profile_targets
      FROM classified r LEFT JOIN public.cursos c ON p_include_resolution AND c.escola_id=p_escola_id AND c.id=r.curso_id;
    END IF;

    IF p_include_resolution THEN
      WITH periods AS (
        SELECT p.*, coalesce(sum(p.peso) OVER (PARTITION BY p.offering_id),0) AS scope_weight
        FROM public.periodos_letivos p
        WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_ano_letivo_id
      ), issues AS (
        SELECT p.*, (p.trava_notas_em IS NOT NULL AND (p.trava_notas_em AT TIME ZONE 'Africa/Luanda')::date < p.data_fim) AS invalid_lock,
          EXISTS(SELECT 1 FROM periods q WHERE q.id<>p.id AND q.offering_id IS NOT DISTINCT FROM p.offering_id
            AND daterange(q.data_inicio,q.data_fim,'[]') && daterange(p.data_inicio,p.data_fim,'[]')) AS overlap
        FROM periods p
      )
      SELECT jsonb_build_object('data_inicio',y.data_inicio,'data_fim',y.data_fim,
        'official_structure_invalid',v_ano_letivo>=2026 AND (v_calendar_scope_invalid OR v_periodos_count<>3 OR v_periodos_overlap OR v_periodos_peso_total NOT IN (0,100)),
        'periods',coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id',i.id,'ano_letivo_id',i.ano_letivo_id,'tipo',i.tipo,'numero',i.numero,
          'data_inicio',i.data_inicio,'data_fim',i.data_fim,'peso',i.peso,'trava_notas_em',i.trava_notas_em,'prazo_efectivo_em',public.academic_grade_deadline(i.data_fim,i.trava_notas_em),
          'offering_id',i.offering_id,'scope_weight',i.scope_weight,'invalid_lock',i.invalid_lock,'overlap',i.overlap,
          'updated_at',i.updated_at,
          'offering_name',(SELECT coalesce(c.nome,o.education_level) FROM public.school_education_offerings o LEFT JOIN public.cursos c ON c.id=o.course_id AND c.escola_id=o.escola_id WHERE o.id=i.offering_id AND o.escola_id=p_escola_id),
          'scope_invalid',i.offering_id IS NOT NULL AND (v_ano_letivo>=2026 OR NOT EXISTS (
            SELECT 1 FROM public.school_education_offerings o WHERE o.id=i.offering_id AND o.escola_id=p_escola_id AND o.status='active'
          ))
        ) ORDER BY i.offering_id,i.numero,i.id) FROM issues i),'[]'::jsonb))
      INTO v_calendar_snapshot
      FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.id=v_ano_letivo_id;
    END IF;
  END IF;

  -- The academic checklist owns the no-offer case.
  v_precos_ok := v_ano_letivo_id IS NOT NULL AND v_price_missing=0;
  v_curriculo_published_ok := v_curriculo_published_ok AND v_curriculum_pending=0;
  v_academico_ok := v_academico_ok AND v_curriculum_pending=0 AND v_med_profiles_missing=0;
  v_financeiro_ok := v_iban_ok AND v_precos_ok AND v_financeiro_config_ok
    AND v_zero_review=0 AND v_finance_start_pending=0;
  v_equipe_ok := v_admin_ok AND v_professores_ok AND v_professor_consistency_ok;
  v_horarios_ok := v_slots_ok AND v_horarios_publicados_ok;
  v_portais_ok := v_admin_portal_ok AND v_professor_portal_ok AND v_aluno_portal_ok;

  v_operational_ok := v_school_status_ok
    AND v_onboarding_setup_ok
    AND v_academico_ok
    AND v_financeiro_ok
    AND v_equipe_ok
    AND v_horarios_ok
    AND v_portais_ok;

  IF NOT v_school_status_ok THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'SCHOOL_STATUS_BLOCKED',
      'area', 'lifecycle',
      'severity', 'critical',
      'title', 'Escola suspensa ou excluída',
      'detail', 'A escola precisa estar ativa para operar todos os portais.'
    ));
  END IF;

  IF NOT v_onboarding_setup_ok THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'ONBOARDING_NOT_FINISHED',
      'area', 'lifecycle',
      'severity', 'critical',
      'title', 'Setup escolar ainda não finalizado',
      'detail', 'O wizard académico/financeiro do portal escolar ainda não foi concluído.'
    ));
  END IF;

  IF NOT v_academico_ok THEN
    IF v_ano_letivo_id IS NULL OR NOT v_ano_ativo THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_YEAR_MISSING',
        'area', 'academico',
        'severity', 'critical',
        'title', 'Ano letivo ativo ausente',
        'detail', 'Defina um ano letivo ativo antes de considerar a escola operacional.'
      ));
    END IF;

    IF NOT v_periodos_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_PERIODS_INVALID',
        'area', 'academico',
        'severity', 'critical',
        'title', 'Períodos letivos inválidos',
        'detail', 'Revise períodos, pesos e travas de notas do ano ativo.'
      ));
    END IF;

    IF v_med_profiles_missing>0 THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code','ACADEMIC_MED_PROFILE_MISSING','area','academico','severity','critical',
        'title','Perfis oficiais por conciliar','detail',format('%s curso(s) sem perfil oficial válido para este ano lectivo.',v_med_profiles_missing)
      ));
    END IF;

    IF NOT v_avaliacao_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_EVALUATION_MISSING',
        'area', 'academico',
        'severity', 'high',
        'title', 'Modelo de avaliação não configurado',
        'detail', 'Avaliação e frequência precisam estar configuradas.'
      ));
    END IF;

    IF NOT v_cursos_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_COURSES_MISSING',
        'area', 'academico',
        'severity', 'high',
        'title', 'Estrutura de cursos ausente',
        'detail', 'A escola precisa ter cursos/estrutura académica cadastrados.'
      ));
    END IF;

    IF NOT v_curriculo_published_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_CURRICULUM_UNPUBLISHED',
        'area', 'academico',
        'severity', 'critical',
        'title', 'Currículo não publicado',
        'detail', 'O currículo precisa estar publicado para a operação académica.'
      ));
    END IF;

    IF NOT v_turmas_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'ACADEMIC_TURMAS_INVALID',
        'area', 'academico',
        'severity', 'critical',
        'title', 'Turmas não operacionais',
        'detail', 'Gere turmas válidas e garanta disciplinas vinculadas.'
      ));
    END IF;
  END IF;

  IF NOT v_financeiro_ok THEN
    IF NOT v_iban_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'FINANCE_IBAN_MISSING',
        'area', 'financeiro',
        'severity', 'high',
        'title', 'IBAN não configurado',
        'detail', 'A escola precisa de IBAN configurado para o setup financeiro.'
      ));
    END IF;

    IF v_price_missing > 0 THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'FINANCE_PRICING_MISSING',
        'area', 'financeiro',
        'severity', 'critical',
        'title', 'Propinas ou vencimentos por definir',
        'detail', format('%s ofertas sem preço válido ou vencimento.',v_price_missing)
      ));
    END IF;

    IF NOT v_financeiro_config_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'FINANCE_CONFIG_MISSING',
        'area', 'financeiro',
        'severity', 'high',
        'title', 'Configurações financeiras incompletas',
        'detail', 'Defina vencimento padrão e parâmetros financeiros globais.'
      ));
    END IF;
  END IF;

  IF NOT v_equipe_ok THEN
    IF NOT v_admin_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'TEAM_ADMIN_MISSING',
        'area', 'equipe',
        'severity', 'critical',
        'title', 'Nenhum admin escolar vinculado',
        'detail', 'É necessário pelo menos um utilizador administrativo vinculado à escola.'
      ));
    END IF;

    IF NOT v_professores_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'TEAM_TEACHERS_MISSING',
        'area', 'equipe',
        'severity', 'high',
        'title', 'Nenhum professor cadastrado',
        'detail', 'Cadastre pelo menos um professor para liberar a operação docente.'
      ));
    END IF;

    IF v_professor_consistency_high > 0 THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'TEAM_TEACHER_CONSISTENCY',
        'area', 'equipe',
        'severity', 'high',
        'title', 'Inconsistências operacionais de professores',
        'detail', 'Existem vínculos/alocações docentes inconsistentes que impedem a operação.'
      ));
    END IF;
  END IF;

  -- Academic follow-up belongs exclusively to the opt-in resolution snapshot.
  -- Never mix ongoing activity with readiness/onboarding blockers.
  IF p_include_resolution AND v_ano_letivo_id IS NOT NULL AND v_ano_ativo THEN
    SELECT count(*)::int INTO v_assessment_realization_pending
    FROM public.calendario_avaliacoes e JOIN public.turmas t ON t.id=e.turma_id AND t.escola_id=e.escola_id
    WHERE e.escola_id=p_escola_id AND e.ano_letivo_id=v_ano_letivo_id AND e.estado='publicado'
      AND e.published_at IS NOT NULL AND e.realizacao_confirmada_em IS NULL
      AND e.data<=(now() AT TIME ZONE 'Africa/Luanda')::date
      AND (CASE WHEN e.fim IS NULL THEN (e.data+1)::timestamp ELSE e.data+e.fim END)<=now() AT TIME ZONE 'Africa/Luanda'
      AND t.session_id=v_ano_letivo_id AND t.ano_letivo_id=v_ano_letivo_id
      AND t.status_validacao='ativo' AND t.status_fecho='ABERTO';
    IF v_assessment_realization_pending>0 THEN
      v_academic_followups:=v_academic_followups||jsonb_build_array(jsonb_build_object('code','ASSESSMENT_REALIZATION_PENDING','area','academico','severity','medium','title','Realização das avaliações por confirmar','detail',format('%s avaliações publicadas aguardam confirmação de realização.',v_assessment_realization_pending)));
    END IF;
  END IF;
  IF v_teacher_unassigned>0 THEN
    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','TEACHER_ASSIGNMENTS_MISSING','area','equipe','severity','medium','title','Disciplinas sem professor','detail',format('%s disciplinas aguardam atribuição.',v_teacher_unassigned)));
  END IF;
  IF v_teacher_mirror_pending>0 THEN
    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','TEACHER_ASSIGNMENT_MIRROR_PENDING','area','equipe','severity','medium','title','Vínculos docentes por confirmar','detail',format('%s disciplinas com vínculo incompleto.',v_teacher_mirror_pending)));
  END IF;
  IF v_teacher_conflicting>0 THEN
    v_blockers:=v_blockers||jsonb_build_array(jsonb_build_object('code','TEACHER_ASSIGNMENT_INCONSISTENCY','area','equipe','severity','medium','title','Atribuições divergentes','detail',format('%s disciplinas têm vínculos docentes divergentes.',v_teacher_conflicting)));
  END IF;

  IF NOT v_horarios_ok THEN
    IF NOT v_slots_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'HORARIOS_SLOTS_MISSING',
        'area', 'horarios',
        'severity', 'high',
        'title', 'Slots de horário ausentes',
        'detail', format('%s turno(s) com tempos por confirmar.',v_turnos_missing)
      ));
    END IF;

    IF NOT v_horarios_publicados_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'HORARIOS_PUBLISH_MISSING',
        'area', 'horarios',
        'severity', 'high',
        'title', 'Quadro horário não publicado',
        'detail', format('%s turma(s) com horário por publicar ou rever.',v_horario_required_turmas-v_turmas_publicadas)
      ));
    END IF;
  END IF;

  IF NOT v_portais_ok THEN
    IF NOT v_aluno_portal_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'PORTAL_ALUNO_DISABLED',
        'area', 'portais',
        'severity', 'medium',
        'title', 'Portal do aluno desativado',
        'detail', 'Ative o portal do aluno para concluir o readiness dos portais.'
      ));
    END IF;

    IF NOT v_professor_portal_ok THEN
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code', 'PORTAL_PROFESSOR_BLOCKED',
        'area', 'portais',
        'severity', 'high',
        'title', 'Portal do professor indisponível',
        'detail', 'O portal do professor depende de docentes válidos e consistentes.'
      ));
    END IF;
  END IF;

  IF v_matriculas_count = 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'STUDENTS_MISSING',
      'area', 'alunos',
      'severity', 'medium',
      'title', 'Nenhum aluno matriculado',
      'detail', 'A escola não possui alunos cadastrados ou matriculados. Importe os alunos para iniciar as operações.'
    ));
  END IF;

  IF v_zero_review > 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code','FINANCE_ZERO_PRICE_REVIEW','area','financeiro','severity','high','title','Confirmar propinas a zero','detail','Existem ofertas com propina a zero. Confirme o preçário e as isenções antes de iniciar cobranças.'));
  END IF;
  IF v_finance_start_pending > 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code','FINANCE_START_PENDING','area','financeiro','severity','high','title','Início de cobrança por confirmar','detail',format('%s matrículas importadas aguardam confirmação da data de início financeiro.',v_finance_start_pending)));
  END IF;
  IF v_rooms_pending > 0 THEN
    -- Rooms are a review, not an admission or billing gate: some schools share
    -- rooms or allocate them through the timetable instead of a fixed homeroom.
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code','ACADEMIC_ROOMS_REVIEW','area','academico','severity','medium','title','Conferir salas das turmas','detail',format('%s turmas sem sala fixa associada.',v_rooms_pending)));
  END IF;
  IF v_curriculum_pending > 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object('code','ACADEMIC_OFFER_CURRICULUM_MISSING','area','academico','severity','high','title','Currículo por confirmar','detail',format('%s turmas não têm currículo publicado para a respectiva oferta e ano.',v_curriculum_pending)));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'escola_id', p_escola_id,
    'ano_letivo', v_ano_letivo,
    'summary', jsonb_build_object(
      'school_status_ok', v_school_status_ok,
      'onboarding_setup_ok', v_onboarding_setup_ok,
      'academico_ok', v_academico_ok,
      'financeiro_ok', v_financeiro_ok,
      'equipe_ok', v_equipe_ok,
      'horarios_ok', v_horarios_ok,
      'portais_ok', v_portais_ok,
      'operational_ok', v_operational_ok
    ),
    'badges', jsonb_build_object(
      'ano_letivo_ok', v_ano_letivo_id IS NOT NULL AND v_ano_ativo,
      'periodos_ok', v_periodos_ok,
      'avaliacao_ok', v_avaliacao_ok,
      'cursos_ok', v_cursos_ok,
      'curriculo_published_ok', v_curriculo_published_ok,
      'turmas_ok', v_turmas_ok,
      'iban_ok', v_iban_ok,
      'precos_ok', v_precos_ok,
      'financeiro_config_ok', v_financeiro_config_ok,
      'admin_ok', v_admin_ok,
      'professores_ok', v_professores_ok,
      'professor_consistency_ok', v_professor_consistency_ok,
      'slots_ok', v_slots_ok,
      'horarios_publicados_ok', v_horarios_publicados_ok,
      'aluno_portal_ok', v_aluno_portal_ok,
      'admin_portal_ok', v_admin_portal_ok,
      'professor_portal_ok', v_professor_portal_ok
    ),
    'metrics', jsonb_build_object(
      'periodos_count', v_periodos_count,
      'cursos_count', v_cursos_count,
      'turmas_count', v_turmas_count,
      'turmas_sem_disciplinas', v_turmas_sem_disciplinas,
      'precos_count', v_precos_count,
      'ofertas_sem_preco', v_price_missing,
      'ofertas_preco_zero_revisao', v_zero_review,
      'matriculas_inicio_financeiro_pendente', v_finance_start_pending,
      'turmas_sem_sala', v_rooms_pending,
      'turmas_sem_curriculo_publicado', v_curriculum_pending,
      'cursos_sem_perfil_med',v_med_profiles_missing,
      'admin_count', v_admin_count,
      'professores_count', v_professores_count,
      'professor_consistency_high', v_professor_consistency_high,
      'teacher_unassigned',v_teacher_unassigned,'teacher_conflicting',v_teacher_conflicting,
      'horario_required_disciplinas', v_horario_required_disciplinas,
      'horario_required_turmas', v_horario_required_turmas,
      'slots_count', v_slots_count,
      'turmas_publicadas', v_turmas_publicadas
    ),
    'blockers', v_blockers
  ) || CASE WHEN p_include_resolution THEN jsonb_build_object('resolution',jsonb_build_object(
    'session_id',v_ano_letivo_id,'active',coalesce(v_ano_ativo,false),'prices',v_price_targets,
    'curricula',v_curriculum_targets,'calendar',v_calendar_snapshot,'official_profiles',v_med_profile_targets,
    'academic_followups',v_academic_followups,
    'assessment_realization_pending',v_assessment_realization_pending,
    'timetables',v_horario_targets,
    'financial_start',v_finance_start_targets,'teachers',jsonb_build_object('registered',v_professores_count,'checks',v_teacher_checks,'classes',v_teacher_targets)
  )) ELSE '{}'::jsonb END;
END;
$function$;
CREATE OR REPLACE FUNCTION klasse_private.school_operational_readiness_core(p_escola_id uuid, p_ano_letivo integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$ SELECT klasse_private.school_operational_readiness_core(p_escola_id,p_ano_letivo,false) $$;
REVOKE ALL ON FUNCTION klasse_private.school_operational_readiness_core(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION klasse_private.school_operational_readiness_core(uuid,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_private.school_setup_metrics_core(
  p_escola_id uuid,
  p_ano_letivo integer,
  p_include_resolution boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_readiness jsonb;
  v_badges jsonb;
  v_metrics jsonb;
  v_ano_letivo integer;
  v_ano_letivo_id uuid;
  v_ano_ativo boolean := false;
  v_periodos_count integer := 0;
  v_periodos_overlap boolean := false;
  v_periodos_peso_total integer := 0;
  v_periodos_trava_invalid boolean := false;
  v_periodos_ok boolean := false;
  v_avaliacao_ok boolean := false;
  v_curriculo_draft_ok boolean := false;
  v_curriculo_published_ok boolean := false;
  v_turmas_count integer := 0;
  v_turmas_sem_disciplinas integer := 0;
  v_turmas_ok boolean := false;
  v_blockers jsonb := '[]'::jsonb;
  v_stage text := 'SETUP_EMPTY';
  v_next_action jsonb;
  v_calendario_href text;
  v_avaliacao_href text;
  v_turmas_href text;
  v_setup_state jsonb;
BEGIN
  v_readiness := klasse_private.school_operational_readiness_core(p_escola_id, p_ano_letivo, p_include_resolution);
  IF coalesce((v_readiness->>'ok')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', coalesce(v_readiness->>'error', 'readiness_unavailable')
    );
  END IF;

  v_ano_letivo := COALESCE((v_readiness->>'ano_letivo')::integer, p_ano_letivo);
  v_badges := COALESCE(v_readiness->'badges', '{}'::jsonb);
  v_metrics := COALESCE(v_readiness->'metrics', '{}'::jsonb);

  SELECT a.id, COALESCE(a.ativo, false)
    INTO v_ano_letivo_id, v_ano_ativo
  FROM public.anos_letivos a
  WHERE a.escola_id = p_escola_id
    AND a.ano = v_ano_letivo
  ORDER BY a.created_at DESC
  LIMIT 1;

  IF v_ano_letivo_id IS NOT NULL THEN
    SELECT
      EXISTS (
        SELECT 1
        FROM public.periodos_letivos p1
        JOIN public.periodos_letivos p2
          ON p1.id < p2.id
         AND p1.escola_id = p_escola_id
         AND p2.escola_id = p_escola_id
         AND p1.ano_letivo_id = v_ano_letivo_id
         AND p2.ano_letivo_id = v_ano_letivo_id
         AND p1.offering_id IS NOT DISTINCT FROM p2.offering_id
         AND daterange(p1.data_inicio, p1.data_fim, '[]') && daterange(p2.data_inicio, p2.data_fim, '[]')
      ),
      CASE WHEN EXISTS (
        SELECT 1 FROM public.periodos_letivos pl
        WHERE pl.escola_id=p_escola_id AND pl.ano_letivo_id=v_ano_letivo_id
        GROUP BY pl.offering_id HAVING coalesce(sum(pl.peso),0) NOT IN (0,100)
      ) THEN -1 ELSE 100 END,
      EXISTS (
        SELECT 1
        FROM public.periodos_letivos pl
        WHERE pl.escola_id = p_escola_id
          AND pl.ano_letivo_id = v_ano_letivo_id
          AND pl.trava_notas_em IS NOT NULL
          AND (pl.trava_notas_em AT TIME ZONE 'Africa/Luanda')::date < pl.data_fim
      )
    INTO v_periodos_overlap, v_periodos_peso_total, v_periodos_trava_invalid;

    SELECT EXISTS (
      SELECT 1
      FROM public.curso_curriculos cc
      WHERE cc.escola_id = p_escola_id
        AND cc.ano_letivo_id = v_ano_letivo_id
        AND cc.status = 'draft'
    )
    INTO v_curriculo_draft_ok;
  END IF;

  v_periodos_count := COALESCE((v_metrics->>'periodos_count')::integer, 0);
  v_turmas_count := COALESCE((v_metrics->>'turmas_count')::integer, 0);
  v_turmas_sem_disciplinas := COALESCE((v_metrics->>'turmas_sem_disciplinas')::integer, 0);
  v_periodos_ok := COALESCE((v_badges->>'periodos_ok')::boolean, false);
  v_avaliacao_ok := COALESCE((v_badges->>'avaliacao_ok')::boolean, false);
  v_curriculo_published_ok := COALESCE((v_badges->>'curriculo_published_ok')::boolean, false);
  v_turmas_ok := COALESCE((v_badges->>'turmas_ok')::boolean, false);

  v_calendario_href := format('/escola/%s/admin/configuracoes/calendario', p_escola_id);
  v_avaliacao_href := format('/escola/%s/admin/configuracoes/avaliacao', p_escola_id);
  v_turmas_href := format('/escola/%s/admin/configuracoes/turmas', p_escola_id);

  IF v_ano_letivo_id IS NULL OR v_ano_ativo IS NOT TRUE THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'NO_ACTIVE_ANO_LETIVO',
      'severity', 'P0',
      'title', 'Ano letivo ativo não encontrado',
      'detail', 'Defina um ano letivo ativo para continuar.',
      'fix_cta', jsonb_build_object('label', 'Configurar ano letivo', 'href', v_calendario_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND v_periodos_count = 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'PERIODOS_INVALID',
      'severity', 'P0',
      'title', 'Períodos letivos ausentes',
      'detail', 'Crie os períodos do ano letivo antes de avançar.',
      'fix_cta', jsonb_build_object('label', 'Configurar períodos', 'href', v_calendario_href)
    ));
  END IF;

  IF v_periodos_overlap THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'PERIODOS_OVERLAP',
      'severity', 'P0',
      'title', 'Períodos sobrepostos',
      'detail', 'Revise as datas para evitar conflitos.',
      'fix_cta', jsonb_build_object('label', 'Rever períodos', 'href', v_calendario_href)
    ));
  END IF;

  IF v_periodos_peso_total NOT IN (0, 100) THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'PESOS_NOT_100',
      'severity', 'P0',
      'title', 'Pesos dos períodos incoerentes',
      'detail', 'A soma dos pesos deve ser 100%.',
      'fix_cta', jsonb_build_object('label', 'Rever pesos', 'href', v_calendario_href)
    ));
  END IF;

  IF v_periodos_trava_invalid THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'PERIODOS_INVALID',
      'severity', 'P0',
      'title', 'Data de fecho das notas inválida',
      'detail', 'A data de fecho das notas deve ser igual ou posterior ao fim do período.',
      'fix_cta', jsonb_build_object('label', 'Rever datas de fecho', 'href', v_calendario_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND NOT v_avaliacao_ok THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'NO_AVALIACAO_MODEL',
      'severity', 'P1',
      'title', 'Modelo de avaliação pendente',
      'detail', 'Defina o modelo de avaliação e frequência.',
      'fix_cta', jsonb_build_object('label', 'Configurar avaliação', 'href', v_avaliacao_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND NOT v_curriculo_published_ok THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'NO_CURRICULO_PUBLISHED',
      'severity', 'P0',
      'area', 'academico',
      'title', 'Currículos por concluir',
      'detail', 'Confirme os currículos em falta para as ofertas deste ano lectivo.',
      'fix_cta', jsonb_build_object('label', 'Rever currículos', 'href', v_turmas_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND v_turmas_count = 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'NO_TURMAS',
      'severity', 'P0',
      'title', 'Nenhuma turma gerada',
      'detail', 'Gere turmas a partir do currículo publicado.',
      'fix_cta', jsonb_build_object('label', 'Configurar turmas', 'href', v_turmas_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND v_turmas_sem_disciplinas > 0 THEN
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'TURMAS_MISSING_DISCIPLINAS',
      'severity', 'P0',
      'title', 'Turmas sem disciplinas',
      'detail', 'Associe as disciplinas em falta às turmas afectadas.',
      'fix_cta', jsonb_build_object('label', 'Rever disciplinas das turmas', 'href', v_turmas_href)
    ));
  END IF;

  IF v_ano_letivo_id IS NOT NULL AND v_ano_ativo THEN
    v_stage := 'SETUP_TEMPORAL_OK';
  END IF;
  IF v_periodos_ok AND v_avaliacao_ok THEN
    v_stage := 'SETUP_AVALIACAO_OK';
  END IF;
  IF v_curriculo_draft_ok THEN
    v_stage := 'SETUP_CURRICULO_DRAFT_OK';
  END IF;
  IF v_curriculo_published_ok THEN
    v_stage := 'SETUP_CURRICULO_PUBLISHED_OK';
  END IF;
  IF v_turmas_ok THEN
    v_stage := 'SETUP_TURMAS_OK';
  END IF;
  IF v_ano_ativo AND v_periodos_ok AND v_avaliacao_ok AND v_curriculo_published_ok AND v_turmas_ok THEN
    v_stage := 'SETUP_READY';
  END IF;

  v_next_action := jsonb_build_object(
    'key',
      CASE
        WHEN v_ano_letivo_id IS NULL OR v_ano_ativo IS NOT TRUE THEN 'CONFIGURE_ANO_LETIVO'
        WHEN NOT v_periodos_ok THEN 'CONFIGURE_PERIODOS'
        WHEN NOT v_avaliacao_ok THEN 'CONFIGURE_AVALIACAO'
        WHEN NOT v_curriculo_published_ok AND NOT v_curriculo_draft_ok THEN 'APPLY_PRESET'
        WHEN NOT v_curriculo_published_ok THEN 'PUBLISH_CURRICULO'
        WHEN NOT v_turmas_ok THEN 'GENERATE_TURMAS'
        ELSE 'RUN_VALIDATION'
      END,
    'label',
      CASE
        WHEN v_ano_letivo_id IS NULL OR v_ano_ativo IS NOT TRUE THEN 'Configurar ano letivo'
        WHEN NOT v_periodos_ok THEN 'Configurar períodos'
        WHEN NOT v_avaliacao_ok THEN 'Configurar avaliação'
        WHEN NOT v_curriculo_published_ok AND NOT v_curriculo_draft_ok THEN 'Configurar currículos em falta'
        WHEN NOT v_curriculo_published_ok THEN 'Publicar currículos em falta'
        WHEN NOT v_turmas_ok THEN 'Configurar turmas'
        ELSE 'Concluir configuração académica'
      END,
    'href',
      CASE
        WHEN v_ano_letivo_id IS NULL OR v_ano_ativo IS NOT TRUE THEN v_calendario_href
        WHEN NOT v_periodos_ok THEN v_calendario_href
        WHEN NOT v_avaliacao_ok THEN v_avaliacao_href
        WHEN NOT v_curriculo_published_ok AND NOT v_curriculo_draft_ok THEN v_turmas_href
        WHEN NOT v_curriculo_published_ok THEN v_turmas_href
        WHEN NOT v_turmas_ok THEN v_turmas_href
        ELSE format('/escola/%s/admin/configuracoes?setup=wizard&step=5', p_escola_id)
      END
  );

  IF v_stage = 'SETUP_READY' AND coalesce((v_readiness->'summary'->>'onboarding_setup_ok')::boolean, false) THEN
    v_next_action := NULL;
  END IF;

  v_setup_state := jsonb_build_object(
    'ok', true,
    'escola_id', p_escola_id,
    'ano_letivo', v_ano_letivo,
    'stage', v_stage,
    'badges', jsonb_build_object(
      'ano_letivo_ok', v_ano_letivo_id IS NOT NULL AND v_ano_ativo,
      'periodos_ok', v_periodos_ok,
      'avaliacao_ok', v_avaliacao_ok,
      'curriculo_draft_ok', v_curriculo_draft_ok,
      'curriculo_published_ok', v_curriculo_published_ok,
      'turmas_ok', v_turmas_ok
    ),
    'blockers', v_blockers,
    'next_action', v_next_action
  );

  RETURN jsonb_build_object(
    'ok', true,
    'setup_state', v_setup_state,
    'operational_readiness', v_readiness
  );
END;
$$;
CREATE OR REPLACE FUNCTION klasse_private.school_setup_metrics_core(p_escola_id uuid, p_ano_letivo integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=''
AS $$ SELECT klasse_private.school_setup_metrics_core(p_escola_id,p_ano_letivo,false) $$;
REVOKE ALL ON FUNCTION klasse_private.school_setup_metrics_core(uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION klasse_private.school_setup_metrics_core(uuid,integer,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.get_school_setup_overview(
  p_escola_id uuid,
  p_ano_letivo integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_escola_id IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF current_setting('role', true) IS DISTINCT FROM 'service_role' THEN
    IF auth.uid() IS NULL OR NOT coalesce(public.klasse_auth_session_live(), false) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    IF NOT coalesce(public.check_super_admin_role(), false) AND (
      p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
      OR NOT coalesce(public.user_has_role_in_school(
        p_escola_id,
        ARRAY['admin_escola', 'admin', 'staff_admin', 'secretaria', 'admin_financeiro']
      ), false)
    ) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN klasse_private.school_setup_metrics_core(p_escola_id, p_ano_letivo,
    current_setting('role', true) = 'authenticated' AND auth.uid() IS NOT NULL AND (
      coalesce(public.check_super_admin_role(),false) OR coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','staff_admin','admin_financeiro','financeiro']),false)
    ));
END;
$$;
-- Extend the existing canonical writer; no new RPC or grants.
DO $deadline_guard$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.upsert_bulk_periodos_letivos(uuid,jsonb)'::regprocedure) IS DISTINCT FROM '2621b1f720cf3d8308427a7d90603439' THEN
    RAISE EXCEPTION 'ACADEMIC_DEADLINE_SOURCE_DRIFT';
  END IF;
END $deadline_guard$;
CREATE OR REPLACE FUNCTION public.upsert_bulk_periodos_letivos(p_escola_id uuid, p_periodos_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_item jsonb;
  v_old public.periodos_letivos%ROWTYPE;
  v_new public.periodos_letivos%ROWTYPE;
  v_lock timestamptz;
  v_year integer;
  v_reason text;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_results jsonb[] := ARRAY[]::jsonb[];
BEGIN
  -- Reuse the session authority when the school-staff security migration is installed.
  -- Do not allow SECURITY DEFINER to bypass its restrictive table policies.
  IF pg_catalog.to_regprocedure('public.klasse_auth_session_live()') IS NOT NULL THEN
    IF public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
    END IF;
  END IF;
  IF v_actor IS NULL OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','diretor']) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_PERIOD_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_periodos_data) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_periodos_data)>20 THEN
    RAISE EXCEPTION 'ACADEMIC_PERIOD_INVALID_PAYLOAD' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM public.escolas WHERE id=p_escola_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SCHOOL_NOT_FOUND' USING ERRCODE='23503'; END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_periodos_data) LOOP
    SELECT p.* INTO v_old
    FROM public.periodos_letivos p
    JOIN public.anos_letivos a ON a.id=p.ano_letivo_id AND a.escola_id=p.escola_id
    WHERE p.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL
      AND p.ano_letivo_id=(v_item->>'ano_letivo_id')::uuid
      AND p.tipo::text=v_item->>'tipo' AND p.numero=(v_item->>'numero')::integer
      AND p.offering_id IS NOT DISTINCT FROM nullif(v_item->>'offering_id','')::uuid
    FOR UPDATE OF p;
    IF NOT FOUND OR v_old.id=ANY(v_seen)
      OR (v_item ? 'id' AND (v_item->>'id')::uuid IS DISTINCT FROM v_old.id)
      OR (v_item->>'data_inicio')::date IS DISTINCT FROM v_old.data_inicio
      OR (v_item->>'data_fim')::date IS DISTINCT FROM v_old.data_fim
      OR (v_item ? 'peso' AND (v_item->>'peso')::smallint IS DISTINCT FROM v_old.peso)
      OR (v_item ? 'source_template_id' AND (v_item->>'source_template_id')::uuid IS DISTINCT FROM v_old.source_template_id)
      OR (v_item ? 'source_item_id' AND (v_item->>'source_item_id')::uuid IS DISTINCT FROM v_old.source_item_id)
      OR (v_item ? 'source_version' AND (v_item->>'source_version') IS DISTINCT FROM v_old.source_version)
    THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_CONTROLLED_WRITE_REQUIRED' USING ERRCODE='23514'; END IF;
    v_seen := array_append(v_seen,v_old.id);
    v_lock := CASE WHEN v_item ? 'trava_notas_em' THEN (v_item->>'trava_notas_em')::timestamptz ELSE v_old.trava_notas_em END;
    IF v_item ? 'expected_updated_at' AND (v_item->>'expected_updated_at')::timestamptz IS DISTINCT FROM v_old.updated_at THEN
      RAISE EXCEPTION 'ACADEMIC_DEADLINE_CONFLICT' USING ERRCODE='40001';
    END IF;
    IF v_lock IS NOT DISTINCT FROM v_old.trava_notas_em THEN
      v_results := array_append(v_results,to_jsonb(v_old));
      CONTINUE;
    END IF;
    IF NOT (v_item ? 'expected_updated_at') OR NOT (v_item ? 'id') OR NOT (v_item ? 'offering_id') THEN
      RAISE EXCEPTION 'ACADEMIC_DEADLINE_VERSION_REQUIRED' USING ERRCODE='23514';
    END IF;
    v_reason := btrim(coalesce(v_item->>'motivo',''));
    IF length(v_reason) NOT BETWEEN 5 AND 1000 THEN
      RAISE EXCEPTION 'ACADEMIC_DEADLINE_REASON_REQUIRED' USING ERRCODE='23514';
    END IF;
    IF v_lock IS NOT NULL AND (v_lock AT TIME ZONE 'Africa/Luanda')::date < v_old.data_fim THEN
      RAISE EXCEPTION 'ACADEMIC_DEADLINE_INVALID' USING ERRCODE='23514';
    END IF;
    SELECT a.ano INTO v_year FROM public.anos_letivos a
      WHERE a.id=v_old.ano_letivo_id AND a.escola_id=p_escola_id AND a.ativo AND a.arquivado_em IS NULL
      AND v_old.data_inicio>=a.data_inicio AND v_old.data_fim<=a.data_fim
      AND (NOT (v_item ? 'year_start') OR (v_item->>'year_start')::date=a.data_inicio)
      AND (NOT (v_item ? 'year_end') OR (v_item->>'year_end')::date=a.data_fim)
      FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_CONTROLLED_WRITE_REQUIRED' USING ERRCODE='23514'; END IF;
    IF v_old.offering_id IS NOT NULL THEN
      -- Official MED terms are shared; never create/authorize per-offer terms
      -- that the grade and publication engines cannot consume.
      IF v_year>=2026 OR NOT EXISTS (
        SELECT 1 FROM public.school_education_offerings o WHERE o.id=v_old.offering_id
          AND o.escola_id=p_escola_id AND o.status='active'
      ) THEN RAISE EXCEPTION 'ACADEMIC_OFFER_CALENDAR_RECONCILIATION_REQUIRED' USING ERRCODE='23514'; END IF;
    END IF;
    IF v_year>=2026 AND (
      (SELECT count(*) FROM public.periodos_letivos p WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_old.ano_letivo_id)<>3
      OR EXISTS (
        SELECT 1 FROM public.periodos_letivos p
        LEFT JOIN public.calendario_template_items i ON i.id=p.source_item_id AND i.template_id=p.source_template_id
        WHERE p.escola_id=p_escola_id AND p.ano_letivo_id=v_old.ano_letivo_id
          AND (p.offering_id IS NOT NULL OR p.tipo::text<>'TRIMESTRE' OR p.numero NOT BETWEEN 1 AND 3
          OR p.source_template_id IS DISTINCT FROM v_old.source_template_id OR p.source_version IS DISTINCT FROM v_old.source_version
          OR i.id IS NULL OR i.tipo::text IS DISTINCT FROM 'PERIODO_LETIVO' OR i.numero IS DISTINCT FROM p.numero
          OR i.data_inicio IS DISTINCT FROM p.data_inicio OR i.data_fim IS DISTINCT FROM p.data_fim OR i.peso IS DISTINCT FROM p.peso)
      ) OR NOT EXISTS (
      SELECT 1 FROM public.calendario_template_items i
      JOIN public.calendario_templates t ON t.id=i.template_id
      JOIN public.calendarios_oficiais_anos c ON c.ano_base=t.ano_base
      JOIN public.anos_letivos a ON a.id=v_old.ano_letivo_id AND a.escola_id=p_escola_id
      WHERE t.id=v_old.source_template_id AND i.id=v_old.source_item_id
        AND c.ano_base=v_year AND c.estado='PUBLICADO' AND t.estado='PUBLICADO' AND t.is_oficial
        AND t.calendario_canonico_ano=v_year AND t.versao_documento=c.versao_documento
        AND v_old.source_version=c.versao_documento
        AND a.data_inicio=c.data_inicio AND a.data_fim=c.data_fim
        AND t.data_inicio=c.data_inicio AND t.data_fim=c.data_fim
        AND v_old.tipo::text='TRIMESTRE' AND i.tipo::text='PERIODO_LETIVO'
        AND i.numero=v_old.numero AND i.data_inicio=v_old.data_inicio AND i.data_fim=v_old.data_fim
        AND i.peso IS NOT DISTINCT FROM v_old.peso
      FOR SHARE OF i,t,c,a
    )) THEN RAISE EXCEPTION 'OFFICIAL_CALENDAR_SOURCE_MISMATCH' USING ERRCODE='23514'; END IF;
    UPDATE public.periodos_letivos SET trava_notas_em=v_lock,
      updated_at=greatest(clock_timestamp(),v_old.updated_at+interval '1 microsecond')
      WHERE escola_id=p_escola_id AND id=v_old.id RETURNING * INTO STRICT v_new;
    INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,before,after,portal,details)
      VALUES(p_escola_id,v_actor,'UPDATE','periodos_letivos',v_new.id::text,to_jsonb(v_old),to_jsonb(v_new),'admin',
        jsonb_build_object('motivo',v_reason,'offering_id',v_old.offering_id,'ano_letivo_id',v_old.ano_letivo_id));
    v_results := array_append(v_results,to_jsonb(v_new));
  END LOOP;
  RETURN jsonb_build_object('data',v_results);
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.upsert_bulk_periodos_letivos(uuid,jsonb) FROM PUBLIC,anon;
-- Effective ordinary grade deadline, shared by all temporal guards.
-- The current official upper bound is unchanged: a later configured lock
-- cannot extend ordinary entry beyond the official end (Luanda midnight).
-- Pure function: no table access, no elevated privileges or new network reads.
CREATE FUNCTION public.academic_grade_deadline(p_end date,p_lock timestamptz)
RETURNS timestamptz LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path='' AS $effective$
  SELECT CASE WHEN p_end IS NULL THEN NULL
    ELSE least(((p_end+1)::timestamp AT TIME ZONE 'Africa/Luanda'),p_lock) END;
$effective$;
REVOKE ALL ON FUNCTION public.academic_grade_deadline(date,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.academic_grade_deadline(date,timestamptz) TO authenticated,service_role;

CREATE FUNCTION public.academic_grade_window_state(p_start date,p_end date,p_lock timestamptz,p_at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path='' AS $window$
  SELECT CASE
    WHEN p_start IS NULL OR p_end IS NULL OR p_start>p_end OR p_at IS NULL THEN 'unconfigured'
    WHEN (p_at AT TIME ZONE 'Africa/Luanda')::date<p_start THEN 'future'
    WHEN p_at>=public.academic_grade_deadline(p_end,p_lock)
      THEN CASE WHEN p_lock IS NOT NULL AND p_lock<=p_at THEN 'locked' ELSE 'past' END
    ELSE 'current' END;
$window$;
REVOKE ALL ON FUNCTION public.academic_grade_window_state(date,date,timestamptz,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.academic_grade_window_state(date,date,timestamptz,timestamptz) TO authenticated,service_role;

-- Resolve the exact annual binding for an official class. This verifies
-- provenance only: an activity date is not permission to launch or close grades.
-- Private, invoker, called by the already-authorized canonical writers.
CREATE FUNCTION internal.med_class_profile_id(p_school uuid,p_class uuid,p_year uuid,p_period uuid DEFAULT NULL)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $med$
  SELECT (array_agg(ct.id ORDER BY o.id))[1]
  FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
  JOIN public.school_education_offerings o ON o.escola_id=t.escola_id AND o.course_id=t.curso_id
  LEFT JOIN public.school_offering_med_year_profiles m ON m.escola_id=t.escola_id AND m.offering_id=o.id AND m.ano_letivo_id=y.id
  LEFT JOIN public.calendario_templates ct ON ct.id=m.calendar_profile_id
  LEFT JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano
  WHERE t.id=p_class AND t.escola_id=p_school AND t.session_id=p_year
    AND t.ano_letivo_id=t.session_id AND t.ano_letivo=y.ano AND y.ano>=2026
    AND ((y.ativo IS TRUE AND o.status='active') OR (y.ativo IS FALSE AND m.offering_id IS NOT NULL))
  HAVING count(*)=1 AND bool_and(coalesce(
    ct.ano_base=y.ano AND ct.calendario_canonico_ano=y.ano AND ct.subsistema=o.education_subsystem
    AND ct.is_oficial AND ct.estado='PUBLICADO' AND c.estado='PUBLICADO'
    AND ct.versao_documento=c.versao_documento AND ct.data_inicio=c.data_inicio AND ct.data_fim=c.data_fim
    AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim
    AND (p_period IS NULL OR EXISTS(
      SELECT 1 FROM public.periodos_letivos p
      JOIN public.calendario_templates source ON source.id=p.source_template_id
      JOIN public.calendario_template_items si ON si.id=p.source_item_id AND si.template_id=source.id
      JOIN public.calendario_template_items pi ON pi.template_id=ct.id AND pi.tipo::text='PERIODO_LETIVO' AND pi.numero=p.numero
      WHERE p.id=p_period AND p.escola_id=p_school AND p.ano_letivo_id=p_year AND p.tipo::text='TRIMESTRE'
        AND p.offering_id IS NULL AND p.numero BETWEEN 1 AND 3
        AND source.ano_base=y.ano AND source.calendario_canonico_ano=y.ano AND source.is_oficial AND source.estado='PUBLICADO'
        AND source.versao_documento=c.versao_documento AND p.source_version=c.versao_documento
        AND source.data_inicio=c.data_inicio AND source.data_fim=c.data_fim
        AND si.tipo::text='PERIODO_LETIVO' AND si.numero=p.numero AND si.data_inicio=p.data_inicio AND si.data_fim=p.data_fim
        AND si.peso IS NOT DISTINCT FROM p.peso
        AND pi.data_inicio=p.data_inicio AND pi.data_fim=p.data_fim AND pi.peso IS NOT DISTINCT FROM p.peso
    )),false));
$med$;
REVOKE ALL ON FUNCTION internal.med_class_profile_id(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Transform the actual installed bodies, preserving existing search paths,
-- ACL, role checks, historical RAA and narrow Curtume documentary exceptions.
-- Only the known predecessor or the reviewed documentary successor is accepted.
DO $consumers$
DECLARE f regprocedure; body text; def text; before_sql text; after_sql text; allowed text[];
BEGIN
 FOR f,before_sql,after_sql,allowed IN VALUES
   ('public.guard_grade_period_source_and_window()'::regprocedure,
    '(v_today > v.ends OR (v.lock_at IS NOT NULL AND now() >= v.lock_at))',
     '(public.academic_grade_window_state(v.begins,v.ends,v.lock_at,now()) IN (''past'',''locked''))' ,
    ARRAY['740ca7d1be36407377a7e41fae646114','cbd33b7d09b6bee44a7e37cdd29f30de'])
 LOOP
   SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,def FROM pg_proc WHERE oid=f;
   IF NOT (md5(body)=ANY(allowed)) OR length(body)-length(replace(body,before_sql,''))<>length(before_sql) THEN
     RAISE EXCEPTION 'ACADEMIC_DEADLINE_CONSUMER_DRIFT: %',f;
   END IF;
   def:=replace(def,before_sql,after_sql);
   IF f='public.guard_grade_period_source_and_window()'::regprocedure THEN
     def:=replace(def,'pl.id AS period_id, pl.numero AS period_num, pl.ano_letivo_id AS period_year_id,',
       'pl.id AS period_id, pl.numero AS period_num, pl.ano_letivo_id AS period_year_id, pl.offering_id AS period_offering, t.curso_id AS turma_course,');
     def:=replace(def,'  IF v.turma_year = 2026 AND (',$scope$
  IF v.period_offering IS NOT NULL AND (v.turma_year>=2026 OR NOT EXISTS(
    SELECT 1 FROM public.school_education_offerings o WHERE o.id=v.period_offering
      AND o.escola_id=NEW.escola_id AND o.course_id=v.turma_course
  )) THEN RAISE EXCEPTION 'ACADEMIC_PERIOD_SCOPE_MISMATCH' USING ERRCODE='23514'; END IF;
  IF v.turma_year>=2026 AND internal.med_class_profile_id(NEW.escola_id,v.turma_id,v.turma_year_id,v.period_id) IS NULL THEN
    RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514';
  END IF;
  IF v.turma_year >= 2026 AND ($scope$);
   END IF;
   EXECUTE def;
 END LOOP;
END $consumers$;

-- Assessment guard: keep audited historical/documentary exceptions and the
-- existing lock logic. Only reconcile the official class/period identity.
DO $assessment$
DECLARE f regprocedure:='public.guard_avaliacoes_when_turma_fechada()'::regprocedure; body text; def text;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,def FROM pg_proc WHERE oid=f;
 IF md5(body) NOT IN ('b61c8ddb77c23b78a9b10567d66bc4bf','8fd9ecaf259609599c00926086a9f313')
   OR position('  SELECT status_fecho INTO v_status FROM public.turmas WHERE id = v_turma_id;' in body)=0
 THEN RAISE EXCEPTION 'ACADEMIC_ASSESSMENT_PROFILE_CONSUMER_DRIFT'; END IF;
 def:=replace(def,'  SELECT status_fecho INTO v_status FROM public.turmas WHERE id = v_turma_id;',$profile$
  IF NEW.ano_letivo>=2026 AND NEW.periodo_letivo_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.turmas t WHERE t.id=v_turma_id AND t.escola_id=NEW.escola_id AND t.ano_letivo=NEW.ano_letivo
      AND internal.med_class_profile_id(NEW.escola_id,t.id,t.session_id,NEW.periodo_letivo_id) IS NOT NULL
  ) THEN RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514'; END IF;
  SELECT status_fecho INTO v_status FROM public.turmas WHERE id = v_turma_id;$profile$);
 EXECUTE def;
END $assessment$;

-- The annual outcome remains under GradeEngine and RAA. Check the source
-- profile only in ordinary academic finalisation, never manual withdrawal
-- or transfer, and never substitute an examination date for the result.
DO $annual$
DECLARE f regprocedure:='public.finalizar_matricula_blindada(uuid,uuid,text,boolean,text)'::regprocedure; body text; def text;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,def FROM pg_proc WHERE oid=f;
 IF md5(body)<>'5122ea8adfddc5b8101edf723072d7c8' THEN RAISE EXCEPTION 'ACADEMIC_ANNUAL_CONSUMER_DRIFT'; END IF;
 def:=replace(def,'    v_grade := public.gradeengine_calcular_situacao(p_matricula_id);',$profile$
    IF v_matricula.ano_letivo>=2026 AND internal.med_class_profile_id(v_escola_id,v_matricula.turma_id,v_matricula.session_id,NULL) IS NULL THEN
      RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514';
    END IF;
    v_grade := public.gradeengine_calcular_situacao(p_matricula_id);$profile$);
 EXECUTE def;
END $annual$;

-- Pauta reservation/conclusion use exact class/year/profile provenance.
-- No extra public RPC, no clock gate, and existing publication tokens,
-- evidence, completeness and idempotence remain the authority.
CREATE FUNCTION internal.guard_med_publication_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $pub$
DECLARE v_class uuid; v_year uuid; v_base int;
BEGIN
 IF TG_TABLE_NAME='pautas_oficiais' THEN
   IF NEW.status NOT IN ('PROCESSING','SUCCESS') THEN RETURN NEW; END IF;
   IF TG_OP='UPDATE' AND NEW.status='SUCCESS' AND OLD.status='SUCCESS'
      AND NEW.turma_id IS NOT DISTINCT FROM OLD.turma_id
      AND NEW.periodo_letivo_id IS NOT DISTINCT FROM OLD.periodo_letivo_id
      AND NEW.escola_id IS NOT DISTINCT FROM OLD.escola_id
      AND NEW.pdf_path IS NOT DISTINCT FROM OLD.pdf_path AND NEW.generated_at IS NOT DISTINCT FROM OLD.generated_at THEN RETURN NEW; END IF;
   -- Restoring the previous official PDF after a failed render must not
   -- destroy evidence or strand a claim; a new success changes generated_at.
   IF TG_OP='UPDATE' AND NEW.status='SUCCESS' AND OLD.status='PROCESSING'
      AND nullif(OLD.pdf_path,'') IS NOT NULL AND OLD.generated_at IS NOT NULL
      AND NEW.pdf_path IS NOT DISTINCT FROM OLD.pdf_path
      AND NEW.generated_at IS NOT DISTINCT FROM OLD.generated_at
      AND NEW.turma_id IS NOT DISTINCT FROM OLD.turma_id
      AND NEW.periodo_letivo_id IS NOT DISTINCT FROM OLD.periodo_letivo_id
      AND NEW.escola_id IS NOT DISTINCT FROM OLD.escola_id THEN RETURN NEW; END IF;
   v_class:=NEW.turma_id;
 ELSE
   SELECT td.turma_id INTO v_class FROM public.turma_disciplinas td WHERE td.id=NEW.turma_disciplina_id AND td.escola_id=NEW.escola_id;
 END IF;
 SELECT t.session_id,t.ano_letivo INTO v_year,v_base FROM public.turmas t WHERE t.id=v_class AND t.escola_id=NEW.escola_id;
 IF (v_base>=2026 OR EXISTS(SELECT 1 FROM public.periodos_letivos p JOIN public.anos_letivos y ON y.id=p.ano_letivo_id AND y.escola_id=p.escola_id WHERE p.id=NEW.periodo_letivo_id AND y.ano>=2026))
   AND (NEW.periodo_letivo_id IS NULL OR internal.med_class_profile_id(NEW.escola_id,v_class,v_year,NEW.periodo_letivo_id) IS NULL) THEN
   RAISE EXCEPTION 'ACADEMIC_MED_PROFILE_NOT_RECONCILED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $pub$;
REVOKE ALL ON FUNCTION internal.guard_med_publication_profile() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_med_pauta_profile
 BEFORE INSERT OR UPDATE OF status,periodo_letivo_id,turma_id,escola_id,pdf_path,generated_at ON public.pautas_oficiais
 FOR EACH ROW EXECUTE FUNCTION internal.guard_med_publication_profile();
CREATE TRIGGER trg_guard_med_pauta_conclusion_profile
 BEFORE INSERT OR UPDATE OF turma_disciplina_id,periodo_letivo_id,escola_id ON public.pauta_conclusoes
 FOR EACH ROW EXECUTE FUNCTION internal.guard_med_publication_profile();

-- Closure of one class must not rewrite the shared school deadline.
-- Retain invoker/RLS and original authority. The ordinary grade window must
-- have already closed; an early class-specific close needs a separate lock.
DO $closure$
DECLARE f regprocedure:='public.fechar_periodo_academico(uuid,uuid,uuid)'::regprocedure; def text; body text;
BEGIN
 SELECT prosrc,pg_get_functiondef(oid) INTO STRICT body,def FROM pg_proc WHERE oid=f;
 IF md5(body)<>'cc24c71c4f2c2c240e0b23d3e40ac446' THEN RAISE EXCEPTION 'ACADEMIC_CLOSURE_CONSUMER_DRIFT'; END IF;
 def:=replace(def,'IF NOT v_has_permission THEN','IF v_has_permission IS DISTINCT FROM TRUE THEN');
 def:=replace(def,'  INSERT INTO public.frequencia_status_periodo (',$check$
  IF v_actor_id IS NULL OR public.klasse_auth_session_live() IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'ACADEMIC_SESSION_NOT_LIVE' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.turmas t
    JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
    JOIN public.periodos_letivos p ON p.ano_letivo_id=y.id AND p.escola_id=t.escola_id
    WHERE t.id=p_turma_id AND t.escola_id=v_escola_id AND y.ativo AND y.arquivado_em IS NULL
      AND p.id=p_periodo_letivo_id AND p.tipo::text='TRIMESTRE' AND p.offering_id IS NULL
      AND p.data_inicio IS NOT NULL AND p.data_inicio<=p.data_fim
      AND (y.ano<2026 OR EXISTS(
        SELECT 1 FROM public.calendario_templates ct JOIN public.calendario_template_items ci ON ci.template_id=ct.id
        JOIN public.calendarios_oficiais_anos c ON c.ano_base=y.ano
        WHERE ct.id=p.source_template_id AND ci.id=p.source_item_id AND ct.ano_base=y.ano AND ct.calendario_canonico_ano=y.ano
          AND ct.is_oficial AND ct.estado='PUBLICADO' AND c.estado='PUBLICADO'
          AND p.source_version=c.versao_documento AND ct.versao_documento=c.versao_documento
          AND ci.tipo::text='PERIODO_LETIVO' AND ci.numero=p.numero AND ci.data_inicio=p.data_inicio
          AND ci.data_fim=p.data_fim AND ci.peso IS NOT DISTINCT FROM p.peso
          AND ct.data_inicio=c.data_inicio AND ct.data_fim=c.data_fim
          AND y.data_inicio=c.data_inicio AND y.data_fim=c.data_fim
      ))
      AND public.academic_grade_window_state(p.data_inicio,p.data_fim,p.trava_notas_em,now()) IN ('past','locked')
  ) THEN RAISE EXCEPTION 'ACADEMIC_CLOSURE_WINDOW_NOT_CLOSED' USING ERRCODE='23514'; END IF;

  INSERT INTO public.frequencia_status_periodo ($check$);
 def:=replace(def,$old$  UPDATE public.periodos_letivos
  SET trava_notas_em = now()
  WHERE id = p_periodo_letivo_id AND escola_id = v_escola_id;
$old$,'');
 def:=replace(def,'Período fechado para frequências e notas.','Frequências consolidadas após o prazo efectivo de notas.');
 EXECUTE def;
END $closure$;
-- Annual bindings are read-only. Portal readers may see only the offering
-- of their own enrolment or their canonical teaching/director assignment.
-- Existing staff policy is unchanged; no service-role client is introduced.
CREATE POLICY annual_med_portal_reader ON public.school_offering_med_year_profiles
FOR SELECT TO authenticated USING (
  escola_id=(SELECT public.current_tenant_escola_id())
  AND (SELECT auth.uid()) IS NOT NULL
  AND (SELECT public.klasse_auth_session_live()) IS TRUE
  AND EXISTS (
    SELECT 1 FROM public.school_education_offerings o
    JOIN public.turmas t ON t.escola_id=o.escola_id AND t.curso_id=o.course_id
    WHERE o.id=school_offering_med_year_profiles.offering_id
      AND o.escola_id=school_offering_med_year_profiles.escola_id
      AND t.session_id=school_offering_med_year_profiles.ano_letivo_id
      AND t.ano_letivo_id=t.session_id
      AND (
        EXISTS(SELECT 1 FROM public.matriculas m
          JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
          WHERE m.escola_id=t.escola_id AND m.turma_id=t.id AND m.session_id=t.session_id
            AND (m.ativo IS TRUE OR y.ativo IS FALSE)
            AND public.portal_user_can_access_aluno(m.aluno_id))
        OR EXISTS(SELECT 1 FROM public.professores p
          WHERE p.escola_id=t.escola_id AND p.profile_id=(SELECT auth.uid())
          AND (t.diretor_turma_id=p.id OR EXISTS(
            SELECT 1 FROM public.turma_disciplinas td
            JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
            JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
            WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=p.id
              AND cm.ativo IS TRUE AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
              AND cc.ano_letivo_id=t.session_id AND cc.status='published'
          )))
      )
  )
);
NOTIFY pgrst,'reload schema';
COMMIT;
