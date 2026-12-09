-- Incremental release: operational settings (#633). Generated; do not hand-edit.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Source: operational_settings_family_suggestions.sql
-- CANDIDATE ONLY. Promote via a generated incremental migration after PG17 tests.
-- The existing SECURITY INVOKER RPC cannot read the four protected family keys.
-- Keep the existing matching algorithm and expose only its existing result shape.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='klasse_family_lookup_executor') THEN
    CREATE ROLE klasse_family_lookup_executor NOLOGIN NOINHERIT NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='klasse_family_lookup_executor'
    AND (rolcanlogin OR rolbypassrls OR rolsuper OR rolcreaterole OR rolcreatedb)) THEN
    RAISE EXCEPTION 'unsafe family lookup executor';
  END IF;
END $$;
GRANT klasse_family_lookup_executor TO postgres;
GRANT USAGE ON SCHEMA public, auth, cc_security TO klasse_family_lookup_executor;
GRANT EXECUTE ON FUNCTION auth.uid(), public.current_tenant_escola_id(),
  public.klasse_auth_session_live(), public.user_has_role_in_school(uuid,text[]),
  cc_security.allowed_aluno(uuid,uuid) TO klasse_family_lookup_executor;
GRANT SELECT (id, escola_id, deleted_at, nome, nome_completo,
  family_pai_key, family_mae_key, family_guardian_key, family_phone_key)
ON public.alunos TO klasse_family_lookup_executor;
DROP POLICY IF EXISTS family_lookup_executor_select ON public.alunos;
CREATE POLICY family_lookup_executor_select ON public.alunos
FOR SELECT TO klasse_family_lookup_executor USING (
  escola_id=(SELECT public.current_tenant_escola_id())
  AND deleted_at IS NULL
  AND (SELECT public.klasse_auth_session_live())
  AND public.user_has_role_in_school(escola_id,ARRAY['admin_escola','admin','secretaria','financeiro','admin_financeiro','staff_admin'])
  AND cc_security.allowed_aluno(escola_id,id)
);
-- Keep the pre-existing function body, explicit role gate, school filters and indexed matching.
GRANT CREATE ON SCHEMA public TO klasse_family_lookup_executor;
ALTER FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) SECURITY DEFINER;
ALTER FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) SET search_path='';
ALTER FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) OWNER TO klasse_family_lookup_executor;
REVOKE CREATE ON SCHEMA public FROM klasse_family_lookup_executor;
REVOKE ALL ON FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) TO authenticated;
-- Fail closed if raw family keys or role membership were exposed.
DO $$
BEGIN
  IF pg_has_role('authenticated','klasse_family_lookup_executor','MEMBER')
    OR pg_has_role('anon','klasse_family_lookup_executor','MEMBER')
    OR has_column_privilege('authenticated','public.alunos','family_pai_key','SELECT')
    OR has_column_privilege('authenticated','public.alunos','family_mae_key','SELECT')
    OR has_column_privilege('authenticated','public.alunos','family_guardian_key','SELECT')
    OR has_column_privilege('authenticated','public.alunos','family_phone_key','SELECT')
    OR has_function_privilege('anon','public.klasse_sugerir_irmaos_v1(uuid,uuid)','EXECUTE')
    OR has_table_privilege('klasse_family_lookup_executor','public.alunos','INSERT')
    OR has_table_privilege('klasse_family_lookup_executor','public.alunos','UPDATE')
    OR has_table_privilege('klasse_family_lookup_executor','public.alunos','DELETE')
  THEN RAISE EXCEPTION 'family lookup security contract violated'; END IF;
END $$;

-- Source: operational_settings_family_batch.sql
-- Candidate: install only after isolated PG17 validation and incremental migration generation.
-- One database transaction; reuse the existing membership writer and its fiscal safeguards.
CREATE OR REPLACE FUNCTION public.klasse_associar_agregado_lote_v1(
 p_escola_id uuid,p_alunos uuid[],p_agregado_id uuid,p_confirmado boolean,
 p_nome text DEFAULT NULL,p_telefone text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_group uuid:=p_agregado_id; v_aluno uuid; v_result jsonb; v_count integer;
BEGIN
 IF auth.uid() IS NULL OR NOT public.klasse_auth_session_live()
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin_escola','admin','secretaria','financeiro','admin_financeiro','staff_admin']),false)
 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_confirmado IS DISTINCT FROM true OR coalesce(cardinality(p_alunos),0) NOT BETWEEN 1 AND 13
 OR array_position(p_alunos,NULL::uuid) IS NOT NULL
 OR (SELECT count(DISTINCT id) FROM unnest(p_alunos) AS u(id))<>cardinality(p_alunos)
 OR (v_group IS NULL AND length(btrim(coalesce(p_nome,''))) NOT BETWEEN 2 AND 160)
 OR length(coalesce(p_telefone,''))>40
 THEN RAISE EXCEPTION 'FAMILY_INPUT_INVALID' USING ERRCODE='22023'; END IF;
 -- Share the same transaction lock as the canonical writer.
 PERFORM pg_advisory_xact_lock(hashtextextended('klasse-family:'||p_escola_id::text,0));
 SELECT count(*) INTO v_count FROM public.alunos a
 WHERE a.escola_id=p_escola_id AND a.id=ANY(p_alunos) AND a.deleted_at IS NULL;
 IF v_count<>cardinality(p_alunos) THEN RAISE EXCEPTION 'FAMILY_STUDENT_UNAVAILABLE' USING ERRCODE='22023'; END IF;
 IF v_group IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.financeiro_agregados_familiares f WHERE f.escola_id=p_escola_id AND f.id=v_group)
 THEN RAISE EXCEPTION 'FAMILY_NOT_FOUND' USING ERRCODE='22023'; END IF;
 -- Prevent a retry of a newly created group from generating a duplicate.
 IF v_group IS NULL AND EXISTS(SELECT 1 FROM public.financeiro_agregados_membros m WHERE m.aluno_id=ANY(p_alunos))
 THEN RAISE EXCEPTION 'FAMILY_MEMBER_CONFLICT' USING ERRCODE='23505'; END IF;
 IF EXISTS(SELECT 1 FROM public.financeiro_agregados_membros m WHERE m.aluno_id=ANY(p_alunos) AND m.agregado_id IS DISTINCT FROM v_group)
 THEN RAISE EXCEPTION 'FAMILY_MEMBER_CONFLICT' USING ERRCODE='23505'; END IF;
 FOR v_aluno IN SELECT id FROM unnest(p_alunos) AS u(id) ORDER BY id LOOP
  v_result:=public.klasse_alterar_agregado_v1(p_escola_id,v_aluno,v_group,true,false,p_nome,p_telefone,NULL);
  IF v_result->>'ok' IS DISTINCT FROM 'true' OR v_result->>'agregado_id' IS NULL
  THEN RAISE EXCEPTION 'FAMILY_WRITE_FAILED'; END IF;
  v_group:=(v_result->>'agregado_id')::uuid;
 END LOOP;
 -- Individual recalculation counters may overlap as membership grows; do not sum them.
 RETURN jsonb_build_object('ok',true,'agregado_id',v_group,'alunos_confirmados',cardinality(p_alunos));
END $$;
REVOKE ALL ON FUNCTION public.klasse_associar_agregado_lote_v1(uuid,uuid[],uuid,boolean,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_associar_agregado_lote_v1(uuid,uuid[],uuid,boolean,text,text) TO authenticated;

-- Source: operational_settings_intake.sql
-- Candidate only; requires PG17 and authenticated tests before incremental migration.
CREATE OR REPLACE FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(
 p_escola_id uuid,p_ano_letivo integer,p_data_inicio timestamptz,p_data_fim timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE v_actor uuid:=auth.uid(); v_active integer; v_year uuid; v_config jsonb;
 v_readiness jsonb; v_window uuid; v_year_end date;
BEGIN
 IF v_actor IS NULL OR NOT public.klasse_auth_session_live()
 OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
 OR NOT public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','admin_financeiro','diretor'])
 THEN RAISE EXCEPTION 'INTAKE_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_data_inicio IS NULL OR p_data_fim IS NULL OR p_data_fim<=p_data_inicio OR p_data_fim<=now()
 THEN RAISE EXCEPTION 'INTAKE_DATES_INVALID' USING ERRCODE='22023'; END IF;
 -- Serialize against school config writers. Read the latest JSON after the row lock.
 SELECT coalesce(e.config_portal_admissao,'{}'::jsonb) INTO v_config FROM public.escolas e WHERE e.id=p_escola_id FOR UPDATE;
 IF NOT FOUND OR jsonb_typeof(v_config)<>'object' THEN RAISE EXCEPTION 'INTAKE_SCHOOL_UNAVAILABLE' USING ERRCODE='42501'; END IF;
 SELECT y.ano INTO STRICT v_active FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ativo;
 IF p_ano_letivo IS DISTINCT FROM v_active+1 THEN RAISE EXCEPTION 'INTAKE_YEAR_INVALID' USING ERRCODE='22023'; END IF;
 SELECT y.id,y.data_fim INTO v_year,v_year_end FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ano=p_ano_letivo;
 IF NOT FOUND OR v_year_end IS NULL OR (p_data_fim AT TIME ZONE 'Africa/Luanda')::date>v_year_end
 THEN RAISE EXCEPTION 'INTAKE_YEAR_NOT_READY' USING ERRCODE='22023'; END IF;
 v_readiness:=public.get_school_operational_readiness(p_escola_id,p_ano_letivo);
 IF NOT coalesce((v_readiness->>'ok')::boolean,false)
 OR NOT coalesce((v_readiness->'badges'->>'curriculo_published_ok')::boolean,false)
 OR NOT coalesce((v_readiness->'badges'->>'turmas_ok')::boolean,false)
 OR NOT coalesce((v_readiness->'badges'->>'precos_ok')::boolean,false)
 THEN RAISE EXCEPTION 'INTAKE_READINESS_INCOMPLETE' USING ERRCODE='23514'; END IF;
 -- Only mutate an enabled window; historical disabled windows remain intact.
 SELECT j.id INTO v_window FROM public.rematricula_janelas j
 WHERE j.escola_id=p_escola_id AND j.ano_letivo=p_ano_letivo AND j.ativa FOR UPDATE;
 IF v_window IS NULL THEN
  INSERT INTO public.rematricula_janelas(escola_id,ano_letivo,data_inicio,data_fim,ativa,created_by,updated_by)
  VALUES(p_escola_id,p_ano_letivo,p_data_inicio,p_data_fim,true,v_actor,v_actor) RETURNING id INTO v_window;
 ELSE
  UPDATE public.rematricula_janelas SET data_inicio=p_data_inicio,data_fim=p_data_fim,updated_at=now(),updated_by=v_actor
  WHERE id=v_window AND escola_id=p_escola_id AND ativa;
  IF NOT FOUND THEN RAISE EXCEPTION 'INTAKE_WINDOW_CONFLICT' USING ERRCODE='40001'; END IF;
 END IF;
 UPDATE public.escolas SET config_portal_admissao=v_config||jsonb_build_object(
  'ano_letivo_admissoes',p_ano_letivo,'ano_letivo_formais_aberto',p_ano_letivo,'modo_portal_admissoes','ingresso_imediato')
 WHERE id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'INTAKE_CONFIG_FORBIDDEN' USING ERRCODE='42501'; END IF;
 INSERT INTO public.audit_logs(escola_id,actor_id,action,entity,entity_id,portal,details)
 VALUES(p_escola_id,v_actor,'ABRIR_INSCRICOES_E_REMATRICULAS','anos_letivos',v_year::text,'secretaria',
 jsonb_build_object('janela_id',v_window,'ano_letivo',p_ano_letivo,'data_inicio',p_data_inicio,'data_fim',p_data_fim));
 RETURN jsonb_build_object('ok',true,'ano_letivo',p_ano_letivo,'data_inicio',p_data_inicio,'data_fim',p_data_fim,
 'candidaturas_formais_abertas',true,'rematriculas_abertas',p_data_inicio<=now(),'janela_agendada',p_data_inicio>now(),'janela_id',v_window);
END $$;
REVOKE ALL ON FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(uuid,integer,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_abrir_ingresso_proximo_ano_v1(uuid,integer,timestamptz,timestamptz) TO authenticated;

-- Source: operational_settings_admin_exception.sql
-- Candidate only. Keep the existing audited trigger; administrative grants are not teacher requests.

CREATE OR REPLACE FUNCTION public.validar_transicao_excecao_pauta()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE v_uid uuid := auth.uid();
DECLARE v_director boolean;
DECLARE v_target uuid := NEW.user_id;
DECLARE v_admin_create boolean := TG_OP='INSERT' AND NEW.status='APROVADO';
BEGIN
  IF v_uid IS NULL OR NOT public.klasse_auth_session_live() OR NEW.escola_id IS DISTINCT FROM public.current_tenant_escola_id() THEN
    RAISE EXCEPTION 'sem_contexto_de_escola' USING ERRCODE='42501';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.ano_letivo_id IS NULL OR NEW.disciplina_id IS NULL OR NEW.disciplina_catalogo_id IS NULL
      OR NEW.trimestre IS NULL OR NEW.trimestre NOT BETWEEN 1 AND 3
      OR NEW.expira_em IS NULL OR NEW.expira_em <= now() OR NEW.expira_em > now()+interval '24 hours 5 minutes'
      OR length(btrim(coalesce(NEW.motivo,''))) NOT BETWEEN 5 AND 1000
      OR NEW.criado_por IS DISTINCT FROM v_uid
    THEN RAISE EXCEPTION 'pedido_de_reabertura_invalido' USING ERRCODE='42501'; END IF;
    IF v_admin_create THEN
      IF v_target IS NULL OR v_target=v_uid OR NEW.solicitado_por IS NOT NULL
        OR NEW.aprovado_por IS DISTINCT FROM v_uid OR NEW.decidido_em IS NULL
        OR NEW.decidido_em NOT BETWEEN now()-interval '5 minutes' AND now()+interval '5 minutes'
        OR NEW.decisao_motivo IS DISTINCT FROM NEW.motivo
        OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=NEW.escola_id AND eu.user_id=v_uid AND eu.papel IN ('diretor','admin_escola','admin','staff_admin','admin_financeiro'))
        OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=NEW.escola_id AND eu.user_id=v_target AND eu.papel='professor')
        OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=NEW.ano_letivo_id AND y.escola_id=NEW.escola_id AND y.ativo)
        OR NOT EXISTS(SELECT 1 FROM public.periodos_letivos pl WHERE pl.escola_id=NEW.escola_id AND pl.ano_letivo_id=NEW.ano_letivo_id AND pl.tipo='TRIMESTRE' AND pl.numero=NEW.trimestre AND pl.data_inicio<=(now() AT TIME ZONE 'Africa/Luanda')::date AND (pl.data_fim<(now() AT TIME ZONE 'Africa/Luanda')::date OR pl.trava_notas_em<=now()))
        OR NOT EXISTS(SELECT 1 FROM public.turmas t WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
      THEN RAISE EXCEPTION 'autorizacao_administrativa_invalida' USING ERRCODE='42501'; END IF;
    ELSE
      IF NEW.status IS DISTINCT FROM 'PENDENTE' OR v_target IS DISTINCT FROM v_uid OR NEW.solicitado_por IS DISTINCT FROM v_uid
        OR NEW.aprovado_por IS NOT NULL OR NEW.decidido_em IS NOT NULL
      THEN RAISE EXCEPTION 'pedido_de_reabertura_invalido' USING ERRCODE='42501'; END IF;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.turmas t
      JOIN public.turma_disciplinas td ON td.turma_id=t.id AND td.escola_id=t.escola_id
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id
        AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=t.ano_letivo_id
        AND cc.status='published'
      JOIN public.professores p ON p.escola_id=t.escola_id AND p.profile_id=v_target
      WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id
        AND t.ano_letivo_id=NEW.ano_letivo_id
        AND (NOT v_admin_create OR (t.session_id=t.ano_letivo_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND td.professor_id=p.id))
        AND td.avaliacao_disciplina_id=NEW.disciplina_id
        AND cm.disciplina_id=NEW.disciplina_catalogo_id
        AND (td.professor_id=p.id OR EXISTS (
          SELECT 1 FROM public.turma_disciplinas_professores tdp
          WHERE tdp.escola_id=t.escola_id AND tdp.turma_id=t.id
            AND tdp.disciplina_id=NEW.disciplina_catalogo_id AND tdp.professor_id=p.id))
        AND NOT EXISTS (
          SELECT 1 FROM public.turma_disciplinas other_td
          WHERE other_td.turma_id=t.id AND other_td.escola_id=t.escola_id
            AND other_td.avaliacao_disciplina_id=NEW.disciplina_id
            AND other_td.id<>td.id
        )
    ) THEN
      RAISE EXCEPTION 'professor_ou_disciplina_nao_autorizados' USING ERRCODE='42501';
    END IF;
    -- O GET prévio da API não evita corridas. Serializar por âmbito de
    -- pedido e recusar outro pedido activo do mesmo professor.
    PERFORM pg_advisory_xact_lock(hashtextextended(
      NEW.escola_id::text || NEW.turma_id::text || NEW.ano_letivo_id::text ||
      NEW.disciplina_id::text || NEW.trimestre::text || v_target::text, 0));
    IF EXISTS (
      SELECT 1 FROM public.excecoes_pauta e
      WHERE e.escola_id=NEW.escola_id AND e.turma_id=NEW.turma_id
        AND e.ano_letivo_id=NEW.ano_letivo_id AND e.disciplina_id=NEW.disciplina_id
        AND e.trimestre=NEW.trimestre AND e.user_id=v_target
        AND e.status IN ('PENDENTE','APROVADO') AND e.expira_em>now()
    ) THEN
      RAISE EXCEPTION 'pedido_duplicado' USING ERRCODE='23505';
    END IF;
    RETURN NEW;
  END IF;

  -- Só a equipa de decisão pode alterar o estado; o professor não pode
  -- conceder acesso por uma chamada REST directa.
  SELECT EXISTS (
    SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=OLD.escola_id
      AND eu.user_id=v_uid
      AND eu.papel IN ('diretor','admin_escola','admin','staff_admin',
                       'admin_secretaria','secretaria','admin_financeiro')
  ) INTO v_director;
  IF NOT v_director AND NOT public.check_super_admin_role() THEN
    RAISE EXCEPTION 'decisao_nao_autorizada' USING ERRCODE='42501';
  END IF;
  IF (to_jsonb(NEW) - ARRAY['status','aprovado_por','decidido_em','decisao_motivo','expira_em'])
     IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['status','aprovado_por','decidido_em','decisao_motivo','expira_em'])
  THEN
    RAISE EXCEPTION 'identidade_do_pedido_imutavel' USING ERRCODE='42501';
  END IF;
  IF NOT (
    (OLD.status='PENDENTE' AND NEW.status IN ('APROVADO','REJEITADO')) OR
    (OLD.status='APROVADO' AND NEW.status='EXPIRADO')
  ) OR NEW.aprovado_por IS DISTINCT FROM v_uid OR NEW.decidido_em IS NULL
     OR NEW.decidido_em < now() - interval '5 minutes'
     OR NEW.decidido_em > now() + interval '5 minutes'
  THEN
    RAISE EXCEPTION 'transicao_de_estado_invalida' USING ERRCODE='42501';
  END IF;
  IF NEW.status='APROVADO' THEN
    IF NEW.expira_em <= now() OR NEW.expira_em > now()+interval '24 hours 5 minutes' THEN
      RAISE EXCEPTION 'prazo_de_aprovacao_invalido' USING ERRCODE='42501';
    END IF;
  ELSIF NEW.status IN ('REJEITADO','EXPIRADO') THEN
    IF length(btrim(coalesce(NEW.decisao_motivo,'')))<5 OR NEW.expira_em>now()+interval '5 minutes' THEN
      RAISE EXCEPTION 'decisao_sem_motivo' USING ERRCODE='42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validar_transicao_excecao_pauta() FROM PUBLIC,anon,authenticated;
-- Existing trigger and update policy remain installed. Add narrowly scoped INSERT and target SELECT.
DROP POLICY IF EXISTS excecoes_pauta_insert_direcao ON public.excecoes_pauta;
CREATE POLICY excecoes_pauta_insert_direcao ON public.excecoes_pauta FOR INSERT TO authenticated
WITH CHECK (
 escola_id=(SELECT public.current_tenant_escola_id()) AND status='APROVADO'
 AND criado_por=(SELECT auth.uid()) AND aprovado_por=(SELECT auth.uid()) AND solicitado_por IS NULL
 AND user_id<>(SELECT auth.uid())
 AND EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=excecoes_pauta.escola_id AND eu.user_id=(SELECT auth.uid()) AND eu.papel IN ('diretor','admin_escola','admin','staff_admin','admin_financeiro'))
);
DROP POLICY IF EXISTS excecoes_pauta_select_target ON public.excecoes_pauta;
CREATE POLICY excecoes_pauta_select_target ON public.excecoes_pauta FOR SELECT TO authenticated
USING (escola_id=(SELECT public.current_tenant_escola_id()) AND user_id=(SELECT auth.uid()));

COMMIT;
