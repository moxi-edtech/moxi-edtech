-- Exact installed scope/closure/locking contracts; separate reduced fixture.
CREATE OR REPLACE FUNCTION public.lock_matricula_for_academic_evidence_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.matricula_id IS NOT NULL THEN
    PERFORM 1 FROM public.matriculas m
    WHERE m.id = NEW.matricula_id AND m.escola_id = NEW.escola_id
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '23503',
        MESSAGE = 'Matrícula não encontrada nesta escola.';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_matricula_for_academic_evidence_v1() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.lock_matricula_for_academic_evidence_v1() TO service_role;

CREATE OR REPLACE FUNCTION internal.matricula_curricular_evidence_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.matriculas%ROWTYPE; offering uuid; school uuid;
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() THEN RETURN NEW; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=NEW.matricula_id FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=m.id)
 THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='frequencias' OR TG_RELID IN (SELECT relid FROM pg_partition_tree('public.frequencias'::regclass)) THEN
   -- Lesson identity, not free-text discipline or legacy course_offering.
   SELECT a.turma_disciplina_id,a.escola_id INTO offering,school FROM public.aulas a WHERE a.id=NEW.aula_id;
 ELSE
   SELECT a.turma_disciplina_id,a.escola_id INTO offering,school FROM public.avaliacoes a WHERE a.id=NEW.avaliacao_id;
 END IF;
 IF offering IS NULL OR school IS DISTINCT FROM m.escola_id OR
   NOT internal.matricula_curricular_eligible_v1(m.escola_id,m.id,offering)
 THEN RAISE EXCEPTION 'CURRICULAR_OFFER_NOT_SELECTED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION internal.matricula_curricular_evidence_guard_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION klasse_private.pedagogical_operation_capability(p_school uuid, p_cap text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
   AND p_cap IN ('lessons.review','attendance.read','calendar.read','calendar.manage','documents.academic.read')
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND a->>'membership_role'='diretor_pedagogico' AND (a->'capabilities' ? p_cap),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$function$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_operation_capability(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_operation_capability(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION klasse_private.pedagogical_operation_turma_scope(p_school uuid, p_cap text, p_turma uuid, p_year uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT klasse_private.pedagogical_operation_capability(p_school,p_cap) THEN RETURN false; END IF;
 RETURN coalesce(EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y
     ON y.id=t.session_id AND y.escola_id=t.escola_id
     WHERE t.id=p_turma AND t.escola_id=p_school AND t.session_id=p_year
       AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
       AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
       AND (p_cap NOT IN ('lessons.review','calendar.manage')
         OR (y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'))),false);
END $function$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_operation_turma_scope(uuid,text,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION klasse_private.pedagogical_attendance_scope(p_school uuid, p_matricula uuid, p_turma uuid DEFAULT NULL::uuid, p_period uuid DEFAULT NULL::uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT klasse_private.pedagogical_operation_capability(p_school,'attendance.read') THEN RETURN false; END IF;
 RETURN coalesce(EXISTS(SELECT 1 FROM public.matriculas m
   WHERE m.id=p_matricula AND m.escola_id=p_school AND (p_turma IS NULL OR m.turma_id=p_turma)
   AND (p_period IS NULL OR EXISTS(SELECT 1 FROM public.periodos_letivos p
     WHERE p.id=p_period AND p.escola_id=m.escola_id AND p.ano_letivo_id=m.session_id))
   AND klasse_private.pedagogical_operation_turma_scope(p_school,'attendance.read',m.turma_id,m.session_id)),false);
END $function$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_attendance_scope(uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_attendance_scope(uuid,uuid,uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.block_frequencias_after_close()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_turma_id uuid;
  v_periodo_id uuid;
begin
  select turma_id
    into v_turma_id
  from public.matriculas
  where id = new.matricula_id
    and escola_id = new.escola_id;

  if v_turma_id is null then
    return new;
  end if;

  if new.periodo_letivo_id is not null then
    v_periodo_id := new.periodo_letivo_id;
  else
    select pl.id
      into v_periodo_id
    from public.periodos_letivos pl
    join public.anos_letivos al
      on al.id = pl.ano_letivo_id
     and al.escola_id = pl.escola_id
    join public.matriculas m
      on m.id = new.matricula_id
     and m.escola_id = new.escola_id
    where pl.escola_id = new.escola_id
      and al.ano = m.ano_letivo
      and pl.tipo = 'TRIMESTRE'
      and new.data between pl.data_inicio and pl.data_fim
    limit 1;

    if v_periodo_id is null then
      raise exception 'Período letivo não resolvido para a data informada.';
    end if;

    new.periodo_letivo_id := v_periodo_id;
  end if;

  if exists (
    select 1
    from public.frequencia_status_periodo fsp
    where fsp.escola_id = new.escola_id
      and fsp.turma_id = v_turma_id
      and fsp.periodo_letivo_id = v_periodo_id
  ) then
    raise exception 'Período fechado para frequência.';
  end if;

  return new;
end;
$function$;
REVOKE ALL ON FUNCTION public.block_frequencias_after_close() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.block_frequencias_after_close() TO service_role;

CREATE POLICY klasse_live_session_guard ON public.frequencia_status_periodo AS RESTRICTIVE FOR ALL TO authenticated USING (( SELECT klasse_auth_session_live() AS klasse_auth_session_live)) WITH CHECK (( SELECT klasse_auth_session_live() AS klasse_auth_session_live));
CREATE POLICY pedagogical_attendance_summary_read_scope ON public.frequencia_status_periodo AS RESTRICTIVE FOR SELECT TO authenticated USING (
CASE
    WHEN (( SELECT klasse_private.is_pedagogical_principal() AS is_pedagogical_principal) AND klasse_private.pedagogical_domain_restricted(escola_id)) THEN klasse_private.pedagogical_attendance_scope(escola_id, matricula_id, turma_id, periodo_letivo_id)
    ELSE true
END);
CREATE POLICY klasse_live_session_guard ON public.frequencias AS RESTRICTIVE FOR ALL TO authenticated USING (( SELECT klasse_auth_session_live() AS klasse_auth_session_live)) WITH CHECK (( SELECT klasse_auth_session_live() AS klasse_auth_session_live));
CREATE POLICY pedagogical_attendance_read_scope ON public.frequencias AS RESTRICTIVE FOR SELECT TO authenticated USING (
CASE
    WHEN (( SELECT klasse_private.is_pedagogical_principal() AS is_pedagogical_principal) AND klasse_private.pedagogical_domain_restricted(escola_id)) THEN klasse_private.pedagogical_attendance_scope(escola_id, matricula_id, NULL::uuid, periodo_letivo_id)
    ELSE true
END);
CREATE TRIGGER a_00_lock_matricula_academic_evidence BEFORE INSERT OR UPDATE ON public.frequencias FOR EACH ROW EXECUTE FUNCTION lock_matricula_for_academic_evidence_v1();
CREATE TRIGGER a_01_curricular_eligibility BEFORE INSERT OR UPDATE ON public.frequencias FOR EACH ROW EXECUTE FUNCTION internal.matricula_curricular_evidence_guard_v1();
CREATE TRIGGER trg_block_frequencias_after_close BEFORE INSERT OR UPDATE ON public.frequencias FOR EACH ROW EXECUTE FUNCTION block_frequencias_after_close();
