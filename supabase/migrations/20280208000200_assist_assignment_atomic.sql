-- One transaction, no parallel queue: existing eventos/notificacoes plus
-- canonical readiness and installed recipient resolver. Requires preceding enum migration.
DO $guard$
BEGIN
  IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid='public.get_users_by_role(uuid,public.user_role[])'::regprocedure)
      IS DISTINCT FROM '5248f2808ff175ceaccfa73e2b06fe7f'
    OR to_regprocedure('klasse_private.school_tuition_readiness_rows(uuid,integer)') IS NULL
  THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_PREREQUISITE_DRIFT'; END IF;
END $guard$;

-- New Assist event cannot be forged using the legacy direct insert policy.
-- Do not alter permission semantics of other event types.
CREATE POLICY assist_event_canonical_insert ON public.eventos AS RESTRICTIVE
  FOR INSERT TO authenticated,anon WITH CHECK (
    tipo::text <> 'assist.pendencia.atribuida' AND entidade_tipo IS DISTINCT FROM 'assist_pendencia'
  );
CREATE POLICY assist_notification_canonical_insert ON public.notificacoes AS RESTRICTIVE
  FOR INSERT TO authenticated,anon WITH CHECK (
    coalesce(agrupamento_chave,'') NOT LIKE 'assist:%' AND coalesce(modal_id,'') NOT LIKE 'assist:%'
  );
REVOKE TRUNCATE ON public.eventos,public.notificacoes FROM PUBLIC,anon,authenticated;

-- Reading and archiving a notification remain possible; a client must not
-- change its event, recipient, grouping, text or creation date to defeat dedupe.
CREATE FUNCTION klasse_private.guard_assist_notification_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=''
AS $fn$
BEGIN
  IF current_user IN ('authenticated','anon') AND
    (coalesce(OLD.agrupamento_chave,'') LIKE 'assist:%' OR coalesce(NEW.agrupamento_chave,'') LIKE 'assist:%'
      OR coalesce(OLD.modal_id,'') LIKE 'assist:%' OR coalesce(NEW.modal_id,'') LIKE 'assist:%')
    AND (to_jsonb(OLD)-ARRAY['lida','lida_em','arquivada','arquivada_em'])
      IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['lida','lida_em','arquivada','arquivada_em'])
  THEN RAISE EXCEPTION 'ASSIST_NOTIFICATION_IMMUTABLE' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION klasse_private.guard_assist_notification_identity() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER assist_notification_identity BEFORE UPDATE ON public.notificacoes
  FOR EACH ROW EXECUTE FUNCTION klasse_private.guard_assist_notification_identity();

-- Closed, server-owned presentation mapping; no caller-provided recipient,
-- payload, URL, title or role. Canonical readiness remains the only diagnosis.
CREATE FUNCTION klasse_private.assign_school_assist_finding(p_escola_id uuid,p_session_id uuid,p_code text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $fn$
DECLARE
  actor uuid:=auth.uid(); actor_role text; actor_count integer;
  school_year integer; snapshot jsonb; finding jsonb; target text;
  roles public.user_role[]; grouping text; event_id uuid; recipient_ids uuid[];
  n integer; rotation jsonb; title text;
BEGIN
  IF actor IS NULL OR p_escola_id IS NULL OR p_session_id IS NULL OR p_code IS NULL
    OR current_setting('role',true) IS DISTINCT FROM 'authenticated'
    OR public.klasse_auth_session_live() IS DISTINCT FROM true
    OR p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()
    OR klasse_identity.legacy_allowed(p_escola_id) IS DISTINCT FROM true
    OR klasse_private.pedagogical_domain_restricted(p_escola_id) IS TRUE
  THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF current_setting('transaction_isolation')<>'read committed'
  THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_RETRY' USING ERRCODE='40001'; END IF;

  -- No new authority: narrow the existing setup role boundary to exact active
  -- membership. New identity-only grants are not translated into legacy roles.
  SELECT min(eu.papel::text),count(DISTINCT eu.papel::text) INTO actor_role,actor_count
    FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
    JOIN public.profiles pr ON pr.user_id=eu.user_id AND pr.deleted_at IS NULL
    WHERE eu.user_id=actor AND eu.escola_id=p_escola_id AND eu.tenant_type='k12'
      AND e.tenant_type='k12' AND e.status='ativa'
      AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions ss
        WHERE ss.school_id=p_escola_id AND ss.user_id=actor);
  IF actor_count<>1 OR actor_role NOT IN ('admin','admin_escola','staff_admin','secretaria','secretaria_financeiro','admin_secretaria','admin_financeiro')
    OR NOT coalesce(public.user_has_role_in_school(p_escola_id,ARRAY['admin','admin_escola','staff_admin','secretaria','admin_financeiro']),false)
  THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  rotation:=public.klasse_password_rotation_status();
  IF rotation->>'required' IS DISTINCT FROM 'false' OR rotation->>'session_stale' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;

  -- Only findings emitted by the canonical operational readiness are accepted.
  CASE
    WHEN p_code IN ('FINANCE_PRICING_MISSING','FINANCE_ZERO_PRICE_REVIEW','FINANCE_START_PENDING','FINANCE_IBAN_MISSING') THEN
      target:='financeiro';
      -- Same-school administrators who can open the existing Estado da Escola
      -- and financial resolvers. Pure financeiro is not silently granted setup.
      roles:=ARRAY['admin_financeiro','admin','admin_escola','staff_admin']::public.user_role[];
    WHEN p_code IN ('TEAM_TEACHERS_MISSING','TEAM_TEACHER_CONSISTENCY','TEACHER_ASSIGNMENTS_MISSING','TEACHER_ASSIGNMENT_MIRROR_PENDING','TEACHER_ASSIGNMENT_INCONSISTENCY','ACADEMIC_TURMAS_INVALID','ONBOARDING_NOT_FINISHED') THEN
      target:='secretaria';
      roles:=ARRAY['secretaria','secretaria_financeiro','admin_financeiro','admin','admin_escola','staff_admin']::public.user_role[];
    WHEN p_code IN ('HORARIOS_SLOTS_MISSING','HORARIOS_PUBLISH_MISSING','ACADEMIC_EVALUATION_MISSING','ACADEMIC_CURRICULUM_UNPUBLISHED','ACADEMIC_OFFER_CURRICULUM_MISSING','ACADEMIC_PERIODS_INVALID','ACADEMIC_MED_PROFILE_MISSING','ASSESSMENT_REALIZATION_PENDING') THEN
      target:='direcao';
      roles:=ARRAY['admin_financeiro','admin','admin_escola','staff_admin']::public.user_role[];
    ELSE RAISE EXCEPTION 'ASSIST_ASSIGNMENT_UNSUPPORTED' USING ERRCODE='22023';
  END CASE;

  -- Serialise attempts before reading recipients/dedupe. No time-bucket edge
  -- and no client-supplied lock key or external idempotency table.
  grouping:='assist:'||p_escola_id::text||':'||p_session_id::text||':'||p_code||':'||target;
  PERFORM pg_advisory_xact_lock(hashtextextended(grouping,0));
  SELECT y.ano INTO school_year FROM public.anos_letivos y
    WHERE y.id=p_session_id AND y.escola_id=p_escola_id AND y.ativo;
  IF school_year IS NULL OR (SELECT count(*) FROM public.anos_letivos y WHERE y.escola_id=p_escola_id AND y.ano=school_year)<>1
  THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_YEAR_UNAVAILABLE' USING ERRCODE='40001'; END IF;
  -- Recheck authority after waiting, then the authoritative pending finding.
  IF public.klasse_auth_session_live() IS DISTINCT FROM true OR klasse_identity.legacy_allowed(p_escola_id) IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_FORBIDDEN' USING ERRCODE='42501'; END IF;
  snapshot:=public.get_school_operational_readiness(p_escola_id,school_year);
  IF snapshot->>'ok' IS DISTINCT FROM 'true' OR (snapshot->>'ano_letivo') IS DISTINCT FROM school_year::text
    OR jsonb_typeof(snapshot->'blockers') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_UNAVAILABLE' USING ERRCODE='40001'; END IF;
  SELECT b INTO finding FROM jsonb_array_elements(snapshot->'blockers') b WHERE b->>'code'=p_code LIMIT 1;
  IF finding IS NULL THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_NOT_PENDING' USING ERRCODE='40001'; END IF;

  -- get_users_by_role checks exact actor, tenant, live session, password and
  -- suspended staff. Additionally exclude revoked identity memberships and
  -- disabled Auth recipients. Do not infer authority from a profile alone.
  SELECT array_agg(DISTINCT r.user_id ORDER BY r.user_id) INTO recipient_ids
  FROM public.get_users_by_role(p_escola_id,roles) r
  JOIN public.escola_users eu ON eu.user_id=r.user_id AND eu.escola_id=p_escola_id AND eu.tenant_type='k12' AND eu.papel::text=r.role::text
  JOIN auth.users u ON u.id=r.user_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
  LEFT JOIN klasse_identity.membership_state st ON st.membership_id=eu.id
  WHERE r.user_id<>actor AND (st.membership_id IS NULL OR (st.state='active' AND NOT st.legacy_blocked))
    AND NOT EXISTS(SELECT 1 FROM public.notificacoes no JOIN public.eventos ev ON ev.id=no.evento_id AND ev.escola_id=no.escola_id
      WHERE no.escola_id=p_escola_id AND no.destinatario_id=r.user_id AND no.created_at>=statement_timestamp()-interval '24 hours'
        AND ev.tipo::text='assist.pendencia.atribuida' AND ev.entidade_tipo='assist_pendencia'
        AND ev.payload->>'agrupamento_chave'=grouping);
  n:=coalesce(cardinality(recipient_ids),0);
  IF n=0 THEN RETURN jsonb_build_object('ok',true,'notified',0,'target',target,'event_id',NULL); END IF;

  title:=CASE target WHEN 'financeiro' THEN 'Configuração financeira por concluir'
    WHEN 'secretaria' THEN 'Configuração escolar por concluir' ELSE 'Configuração académica por concluir' END;
  INSERT INTO public.eventos(escola_id,tipo,payload,actor_id,actor_role,entidade_tipo)
    VALUES(p_escola_id,'assist.pendencia.atribuida',jsonb_build_object('code',p_code,'ano_letivo_id',p_session_id,
      'target_role',target,'agrupamento_chave',grouping),actor,actor_role,'assist_pendencia')
    RETURNING id INTO event_id;
  INSERT INTO public.notificacoes(escola_id,evento_id,destinatario_id,titulo,corpo,prioridade,action_label,action_url,gatilho,tipo,modal_id,agrupamento_chave)
    SELECT p_escola_id,event_id,u,title,'Esta pendência foi passada para a sua equipa. Consulte o Estado da escola.',
      'info','Resolver','/escola/'||p_escola_id::text||'/admin/configuracoes','H','A','assist:'||p_code,grouping
    FROM unnest(recipient_ids) u;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>cardinality(recipient_ids) THEN RAISE EXCEPTION 'ASSIST_ASSIGNMENT_INCOMPLETE' USING ERRCODE='40001'; END IF;
  RETURN jsonb_build_object('ok',true,'notified',n,'target',target,'event_id',event_id);
END
$fn$;
REVOKE ALL ON FUNCTION klasse_private.assign_school_assist_finding(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.assign_school_assist_finding(uuid,uuid,text) TO authenticated;
CREATE FUNCTION public.assign_school_assist_finding(p_escola_id uuid,p_session_id uuid,p_code text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=''
AS $fn$ SELECT klasse_private.assign_school_assist_finding(p_escola_id,p_session_id,p_code) $fn$;
REVOKE ALL ON FUNCTION public.assign_school_assist_finding(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.assign_school_assist_finding(uuid,uuid,text) TO authenticated;
