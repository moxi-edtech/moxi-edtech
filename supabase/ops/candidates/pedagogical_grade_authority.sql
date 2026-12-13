-- Forward-only candidate following the domain fence and exam authority.
-- No existing policy or evidence guard is dropped.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM '8719e5136a71a7804ffe8c4f5c9ac509'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.validar_transicao_excecao_pauta()')) IS DISTINCT FROM '11174bdf40b83e3bffd2063e9a9457a9'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.audit_excecao_pauta_changes()')) IS DISTINCT FROM '81e235511f1a45be394b99aafe06a5dc'
 OR to_regprocedure('klasse_private.pedagogical_domain_restricted(uuid)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.notas'::regclass AND relrowsecurity)
 OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid='public.excecoes_pauta'::regclass AND relrowsecurity)
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.excecoes_pauta'::regclass AND tgname='trg_audit_excecoes_pauta_changes' AND tgenabled IN ('O','A'))
 OR NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.excecoes_pauta'::regclass AND tgname='validar_transicao_excecao_pauta' AND tgenabled IN ('O','A'))
 THEN RAISE EXCEPTION 'PEDAGOGICAL_GRADE_BASELINE_CHANGED'; END IF;
END $preflight$;
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN pedagogical_grades_enabled boolean NOT NULL DEFAULT false,
 ADD COLUMN pedagogical_reopening_enabled boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT pedagogical_reopening_requires_grades CHECK (NOT pedagogical_reopening_enabled OR pedagogical_grades_enabled);
CREATE OR REPLACE FUNCTION klasse_private.institutional_membership_authority(p_school uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 v_uid uuid := auth.uid();
 v_state jsonb;
 v_role text;
 v_portal text;
 v_caps text[];
BEGIN
 IF v_uid IS NULL OR p_school IS NULL THEN RETURN NULL; END IF;
 -- This includes the live session generation check after hardening. Check
 -- the helper explicitly as defence against deploying an older status RPC.
 IF NOT coalesce(public.klasse_auth_session_live(),false) THEN RETURN NULL; END IF;
 v_state := public.klasse_password_rotation_status();
 IF (v_state->>'required') IS DISTINCT FROM 'false'
    OR (v_state->>'session_stale') IS DISTINCT FROM 'false' THEN RETURN NULL; END IF;
 SELECT eu.papel INTO v_role
 FROM public.escola_users eu JOIN public.escolas e ON e.id=eu.escola_id
 JOIN public.profiles p ON p.user_id=eu.user_id AND p.deleted_at IS NULL
 WHERE eu.user_id=v_uid AND eu.escola_id=p_school AND eu.tenant_type='k12'
   AND e.tenant_type='k12' AND e.status='ativa'
   AND p.role::text <> 'guest'
   AND NOT EXISTS (SELECT 1 FROM klasse_presence_private.school_staff_suspensions x
      WHERE x.school_id=p_school AND x.user_id=v_uid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Conservative bridge for existing staff. These capabilities are the
 -- initial presentation ceiling, NOT approval of a legacy API or route.
 -- Director capabilities are a presentation ceiling. No role assignment or domain grant here.
 CASE v_role
 WHEN 'admin','admin_escola','staff_admin' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'admin_financeiro' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','finance.summary','staff.summary','operations.summary'];
 WHEN 'secretaria','admin_secretaria','admin_secretario' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary'];
 WHEN 'secretaria_financeiro' THEN
   v_portal := 'secretaria'; v_caps := ARRAY['dashboard.read','operations.summary','finance.summary'];
 WHEN 'financeiro' THEN
   v_portal := 'financeiro'; v_caps := ARRAY['dashboard.read','finance.summary'];
 WHEN 'diretor' THEN
   v_portal := 'admin'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
 WHEN 'diretor_pedagogico' THEN
   v_portal := 'operacoes'; v_caps := ARRAY['dashboard.read','academic.summary','curriculum.read','curriculum.manage'];
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_exams_enabled) THEN
     v_caps:=v_caps||ARRAY['exams.read','exams.review','exams.approve'];
   END IF;
   IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
       WHERE g.school_id=p_school AND g.enabled AND g.pedagogical_grades_enabled) THEN
     v_caps:=v_caps||ARRAY['grades.read'];
     IF EXISTS(SELECT 1 FROM klasse_presence_private.institutional_staff_rollout g
         WHERE g.school_id=p_school AND g.pedagogical_reopening_enabled) THEN
       v_caps:=v_caps||ARRAY['grades.reopen'];
     END IF;
   END IF;
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;

CREATE FUNCTION klasse_private.pedagogical_grade_allowed(p_school uuid,p_cap text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $grade$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
  AND p_cap IN ('grades.read','grades.reopen')
  AND a->>'membership_role'='diretor_pedagogico' AND (a->'capabilities' ? p_cap),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$grade$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_grade_allowed(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_grade_allowed(uuid,text) TO authenticated;

-- Existing grade RLS is still authoritative; the extra gate restricts DP.
CREATE POLICY pedagogical_grade_read_gate ON public.notas AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
 THEN klasse_private.pedagogical_grade_allowed(escola_id,'grades.read') ELSE true END);
-- Only decisions of existing requests. Never extend the administrative-create policy.
CREATE POLICY pedagogical_reopening_select ON public.excecoes_pauta FOR SELECT TO authenticated
 USING (klasse_private.pedagogical_grade_allowed(escola_id,'grades.reopen') AND cc_security.allowed_turma(escola_id,turma_id,(SELECT t.ano_letivo FROM public.turmas t WHERE t.escola_id=excecoes_pauta.escola_id AND t.id=excecoes_pauta.turma_id)));

CREATE POLICY pedagogical_reopening_update ON public.excecoes_pauta FOR UPDATE TO authenticated
 USING (klasse_private.pedagogical_grade_allowed(escola_id,'grades.reopen') AND status IN ('PENDENTE','APROVADO'))
 WITH CHECK (klasse_private.pedagogical_grade_allowed(escola_id,'grades.reopen') AND status IN ('APROVADO','REJEITADO','EXPIRADO'));
CREATE POLICY pedagogical_reopening_read_gate ON public.excecoes_pauta AS RESTRICTIVE FOR SELECT TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
 THEN klasse_private.pedagogical_grade_allowed(escola_id,'grades.reopen') AND cc_security.allowed_turma(escola_id,turma_id,(SELECT t.ano_letivo FROM public.turmas t WHERE t.escola_id=excecoes_pauta.escola_id AND t.id=excecoes_pauta.turma_id)) ELSE true END);
-- Protect both direct inserts/deletes and permissive legacy policies.
CREATE POLICY pedagogical_reopening_update_fence ON public.excecoes_pauta AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
 THEN klasse_private.pedagogical_grade_allowed(escola_id,'grades.reopen') ELSE true END)
 WITH CHECK (CASE WHEN (SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)
 THEN klasse_private.pedagogical_grade_allowed(escola_id,'grades.reopen') ELSE true END);
CREATE POLICY pedagogical_reopening_insert_fence ON public.excecoes_pauta AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)));
CREATE POLICY pedagogical_reopening_delete_fence ON public.excecoes_pauta AS RESTRICTIVE FOR DELETE TO authenticated
 USING (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)));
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
  IF klasse_private.pedagogical_domain_restricted(NEW.escola_id) THEN
    IF TG_OP='INSERT' THEN RAISE EXCEPTION 'pedagogical_reopening_decision_only' USING ERRCODE='42501'; END IF;
    IF NOT klasse_private.pedagogical_grade_allowed(OLD.escola_id,'grades.reopen')
      OR OLD.user_id IS NULL OR OLD.user_id=v_uid OR OLD.solicitado_por IS DISTINCT FROM OLD.user_id
      OR cc_security.allowed_turma(OLD.escola_id,OLD.turma_id,(SELECT turma.ano_letivo FROM public.turmas turma WHERE turma.id=OLD.turma_id AND turma.escola_id=OLD.escola_id)) IS DISTINCT FROM true
      OR (OLD.status='PENDENTE' AND OLD.expira_em<=now())
      OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=OLD.escola_id AND eu.user_id=OLD.user_id AND eu.tenant_type='k12' AND eu.papel='professor')
      OR length(btrim(coalesce(NEW.decisao_motivo,''))) NOT BETWEEN 5 AND 1000
    THEN RAISE EXCEPTION 'pedagogical_reopening_forbidden' USING ERRCODE='42501'; END IF;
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
  IF NOT v_director AND NOT klasse_private.pedagogical_grade_allowed(OLD.escola_id,'grades.reopen') AND NOT public.check_super_admin_role() THEN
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

-- Teacher/student identities and recorded grade/attendance evidence are not
-- academic-assignment writers. DP cannot directly alter any of these.
DO $fence$
DECLARE rel text; target regclass;
BEGIN
 FOREACH rel IN ARRAY ARRAY['alunos','professores','notas','frequencias'] LOOP
  target:=to_regclass('public.'||rel);
  IF target IS NULL OR NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=target AND relrowsecurity) THEN
   RAISE EXCEPTION 'PEDAGOGICAL_FENCE_REQUIRES_RLS: %',rel; END IF;
  EXECUTE format('CREATE POLICY pedagogical_identity_insert_fence ON %s AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)))',target);
  EXECUTE format('CREATE POLICY pedagogical_identity_update_fence ON %s AS RESTRICTIVE FOR UPDATE TO authenticated USING (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id))) WITH CHECK (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)))',target);
  EXECUTE format('CREATE POLICY pedagogical_identity_delete_fence ON %s AS RESTRICTIVE FOR DELETE TO authenticated USING (NOT ((SELECT klasse_private.is_pedagogical_principal()) AND klasse_private.pedagogical_domain_restricted(escola_id)))',target);
 END LOOP;
END $fence$;
NOTIFY pgrst,'reload schema';
COMMIT;
