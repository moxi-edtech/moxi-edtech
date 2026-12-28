-- Disposable reduced exam schema for the actual installed regular result
-- context guard and locking function; no production data.
ALTER TABLE public.exame_resultados ADD COLUMN id uuid PRIMARY KEY,ADD COLUMN escola_id uuid,ADD COLUMN exame_sessao_id uuid,
 ADD COLUMN exame_componente_id uuid,ADD COLUMN aluno_id uuid,ADD COLUMN turma_disciplina_id uuid,ADD COLUMN nota numeric,ADD COLUMN estado text,
 ADD COLUMN observacao text,ADD COLUMN lancado_por uuid,ADD COLUMN lancado_em timestamptz,
 ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN updated_at timestamptz DEFAULT now(),ADD COLUMN updated_by uuid,
 ADD COLUMN dependencia_id uuid,ADD COLUMN alvo_pap boolean NOT NULL DEFAULT false;
CREATE TABLE public.exame_sessoes(id uuid PRIMARY KEY,escola_id uuid,ano_letivo_id uuid,turma_id uuid,tipo text,modalidade text,
 estado text,data_inicio date,data_fim date,dependencia_id uuid,pap_matricula_id uuid);
CREATE TABLE public.exame_componentes(id uuid PRIMARY KEY,escola_id uuid,exame_sessao_id uuid,codigo text,peso numeric,nota_max numeric);
ALTER TABLE public.dependencias_academicas_transicao ADD COLUMN id uuid PRIMARY KEY,ADD COLUMN escola_id uuid,
 ADD COLUMN aluno_id uuid,ADD COLUMN historico_transitado_origem_id uuid,ADD COLUMN status text,ADD COLUMN exame_sessao_id uuid;
SET check_function_bodies=false;
CREATE OR REPLACE FUNCTION internal.raa_pap_result_delete_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
 IF OLD.alvo_pap THEN RAISE EXCEPTION 'RAA_PAP_RESULT_IMMUTABLE' USING ERRCODE='23514'; END IF;
 RETURN OLD;
END $function$;
REVOKE ALL ON FUNCTION internal.raa_pap_result_delete_guard_v1() FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.raa_assert_exam_result_context_v2()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_m public.matriculas%ROWTYPE;
  v_s public.exame_sessoes%ROWTYPE;
  v_cd public.exame_componentes%ROWTYPE;
  v_td public.turma_disciplinas%ROWTYPE;
BEGIN
  -- PAP is not a curricular or dependency result.
  IF TG_OP='UPDATE' AND OLD.alvo_pap IS DISTINCT FROM NEW.alvo_pap THEN
    RAISE EXCEPTION 'RAA_PAP_TARGET_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF NEW.alvo_pap THEN
    PERFORM internal.raa_documentary_require_actor_v1(NEW.escola_id);
    SELECT * INTO v_m FROM public.matriculas WHERE id=NEW.matricula_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_s FROM public.exame_sessoes WHERE id=NEW.exame_sessao_id AND escola_id=NEW.escola_id FOR UPDATE;
    SELECT * INTO v_cd FROM public.exame_componentes WHERE id=NEW.exame_componente_id AND escola_id=NEW.escola_id;
    IF v_m.id IS NULL OR v_s.id IS NULL OR v_cd.id IS NULL
      OR v_s.tipo IS DISTINCT FROM 'pap' OR v_s.pap_matricula_id IS DISTINCT FROM v_m.id
      OR v_s.estado IS DISTINCT FROM 'aberta' OR v_m.aluno_id IS DISTINCT FROM NEW.aluno_id
      OR v_m.session_id IS DISTINCT FROM v_s.ano_letivo_id OR v_cd.exame_sessao_id IS DISTINCT FROM v_s.id
      OR v_cd.codigo IS DISTINCT FROM 'classificacao_juri' OR v_cd.nota_max<>20
      OR NEW.dependencia_id IS NOT NULL OR NEW.turma_disciplina_id IS NOT NULL
      OR NEW.nota IS NULL OR NEW.nota<0 OR NEW.nota>20
      OR NOT internal.raa_pap_finalista_v1(v_m.id, NEW.escola_id)
    THEN RAISE EXCEPTION 'RAA_PAP_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
    IF TG_OP='INSERT' THEN
      IF NEW.estado IS DISTINCT FROM 'submetido' OR NEW.lancado_por IS DISTINCT FROM auth.uid()
      THEN RAISE EXCEPTION 'RAA_PAP_SUBMISSION_INVALID' USING ERRCODE='23514'; END IF;
    ELSE
      IF OLD.estado IS DISTINCT FROM 'submetido' OR NEW.estado IS DISTINCT FROM 'validado'
      OR (NEW.id,NEW.escola_id,NEW.exame_sessao_id,NEW.exame_componente_id,NEW.matricula_id,
          NEW.aluno_id,NEW.nota,NEW.lancado_por)
         IS DISTINCT FROM (OLD.id,OLD.escola_id,OLD.exame_sessao_id,OLD.exame_componente_id,OLD.matricula_id,
          OLD.aluno_id,OLD.nota,OLD.lancado_por)
      THEN RAISE EXCEPTION 'RAA_PAP_RESULT_IMMUTABLE' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM public.exame_sessoes WHERE id=NEW.exame_sessao_id AND tipo='pap') THEN
    RAISE EXCEPTION 'RAA_PAP_TARGET_REQUIRED' USING ERRCODE='23514';
  END IF;
  -- An external result must never use the regular guard's curricular target.
  IF TG_OP='UPDATE' AND OLD.dependencia_id IS DISTINCT FROM NEW.dependencia_id THEN
    RAISE EXCEPTION 'RAA_EXAM_TARGET_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF NEW.dependencia_id IS NOT NULL THEN
    PERFORM internal.raa_documentary_require_actor_v1(NEW.escola_id);
    SELECT * INTO v_m FROM public.matriculas WHERE id=NEW.matricula_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_s FROM public.exame_sessoes WHERE id=NEW.exame_sessao_id AND escola_id=NEW.escola_id FOR SHARE;
    SELECT * INTO v_cd FROM public.exame_componentes WHERE id=NEW.exame_componente_id AND escola_id=NEW.escola_id;
    IF v_m.id IS NULL OR v_s.id IS NULL OR v_cd.id IS NULL
      OR v_m.aluno_id IS DISTINCT FROM NEW.aluno_id
      OR v_m.session_id IS DISTINCT FROM v_s.ano_letivo_id
      OR v_s.dependencia_id IS DISTINCT FROM NEW.dependencia_id OR v_s.turma_id IS NOT NULL
      OR v_s.tipo IS DISTINCT FROM 'extraordinario' OR NEW.turma_disciplina_id IS NOT NULL
      OR v_cd.exame_sessao_id IS DISTINCT FROM v_s.id OR v_cd.nota_max<>20
      OR NEW.nota IS NULL OR NEW.nota<0 OR NEW.nota>20
      OR NOT EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao d
         WHERE d.id=NEW.dependencia_id AND d.escola_id=NEW.escola_id AND d.aluno_id=NEW.aluno_id
           AND d.matricula_destino_id=NEW.matricula_id AND d.historico_transitado_origem_id IS NOT NULL
           AND d.status<>'cancelada' AND d.exame_sessao_id=NEW.exame_sessao_id)
    THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_EXAM_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
    IF TG_OP='INSERT' THEN
      IF v_m.status IS DISTINCT FROM 'ativo' OR NOT v_m.ativo OR v_s.estado<>'aberta'
        OR v_s.data_inicio>(now() AT TIME ZONE 'Africa/Luanda')::date
        OR NEW.estado<>'submetido' OR NEW.lancado_por IS DISTINCT FROM auth.uid()
      THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_EXAM_SUBMISSION_INVALID' USING ERRCODE='23514'; END IF;
    ELSE
      IF v_s.estado<>'aberta' OR OLD.estado<>'submetido' OR NEW.estado NOT IN ('validado','anulado')
        OR (NEW.id,NEW.escola_id,NEW.exame_sessao_id,NEW.exame_componente_id,NEW.matricula_id,NEW.aluno_id,NEW.turma_disciplina_id,NEW.nota,NEW.lancado_por)
          IS DISTINCT FROM (OLD.id,OLD.escola_id,OLD.exame_sessao_id,OLD.exame_componente_id,OLD.matricula_id,OLD.aluno_id,OLD.turma_disciplina_id,OLD.nota,OLD.lancado_por)
      THEN RAISE EXCEPTION 'RAA_DOCUMENTARY_EXAM_RESULT_IMMUTABLE' USING ERRCODE='23514'; END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM public.exame_sessoes s WHERE s.id=NEW.exame_sessao_id AND s.dependencia_id IS NOT NULL) THEN
    RAISE EXCEPTION 'RAA_REGULAR_RESULT_IN_DOCUMENTARY_SESSION' USING ERRCODE='23514';
  END IF;
  IF coalesce(public.raa_lock_exam_session(NEW.escola_id,NEW.exame_sessao_id),'') NOT IN ('aberta','publicada') THEN
    RAISE EXCEPTION 'EXAM_SESSION_LOCKED' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    SELECT * INTO v_m FROM public.matriculas WHERE id=NEW.matricula_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_s FROM public.exame_sessoes WHERE id=NEW.exame_sessao_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_cd FROM public.exame_componentes WHERE id=NEW.exame_componente_id AND escola_id=NEW.escola_id;
    SELECT * INTO v_td FROM public.turma_disciplinas WHERE id=NEW.turma_disciplina_id AND escola_id=NEW.escola_id;
    IF v_m.id IS NULL OR v_s.id IS NULL OR v_cd.id IS NULL OR v_td.id IS NULL
      OR v_m.aluno_id IS DISTINCT FROM NEW.aluno_id
      OR v_m.turma_id IS DISTINCT FROM v_td.turma_id
      OR v_m.session_id IS DISTINCT FROM v_s.ano_letivo_id
      OR (v_s.turma_id IS NOT NULL AND v_s.turma_id IS DISTINCT FROM v_m.turma_id)
      OR v_cd.exame_sessao_id IS DISTINCT FROM v_s.id
      OR v_m.status <> 'ativo'
      OR v_s.estado NOT IN ('aberta','publicada')
      OR NEW.estado <> 'submetido'
      OR NEW.nota IS NULL OR NEW.nota < 0 OR NEW.nota > v_cd.nota_max THEN
      RAISE EXCEPTION 'Resultado de exame sem vínculo/estado/escala legal' USING ERRCODE='23514';
    END IF;
    IF (SELECT auth.uid()) IS NOT NULL AND NEW.lancado_por IS DISTINCT FROM (SELECT auth.uid()) THEN
      RAISE EXCEPTION 'Executor do lançamento difere do utilizador autenticado' USING ERRCODE='42501';
    END IF;
  ELSIF TG_OP='UPDATE' THEN
    IF OLD.estado <> 'submetido' OR NEW.estado NOT IN ('submetido','validado','anulado')
      OR (NEW.id,NEW.escola_id,NEW.exame_sessao_id,NEW.exame_componente_id,
          NEW.matricula_id,NEW.aluno_id,NEW.turma_disciplina_id,NEW.nota,NEW.lancado_por)
      IS DISTINCT FROM
         (OLD.id,OLD.escola_id,OLD.exame_sessao_id,OLD.exame_componente_id,
          OLD.matricula_id,OLD.aluno_id,OLD.turma_disciplina_id,OLD.nota,OLD.lancado_por) THEN
      RAISE EXCEPTION 'Resultado submetido é imutável: use a validação oficial' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.raa_assert_exam_result_context_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.raa_assert_exam_result_context_v2() TO service_role;

CREATE OR REPLACE FUNCTION public.raa_guard_published_exam_components()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE session_state text;
BEGIN
 session_state:=public.raa_lock_exam_session(NEW.escola_id,NEW.exame_sessao_id);
 IF coalesce(session_state,'') NOT IN ('rascunho','aberta') THEN
   RAISE EXCEPTION 'EXAM_SESSION_LOCKED' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.raa_guard_published_exam_components() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.raa_guard_published_exam_components() TO service_role;

CREATE OR REPLACE FUNCTION public.trigger_sync_dependencias_exame_resultado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_matricula_id uuid;
  v_escola_id uuid;
  v_destino record;
BEGIN
  -- Documentary dependency targets must never enter the legacy transition sync.
  IF TG_OP = 'DELETE' THEN
    IF OLD.dependencia_id IS NOT NULL OR OLD.alvo_pap THEN RETURN OLD; END IF;
  ELSE
    IF NEW.dependencia_id IS NOT NULL OR NEW.alvo_pap THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    v_matricula_id := OLD.matricula_id;
    v_escola_id := OLD.escola_id;
  ELSE
    v_matricula_id := NEW.matricula_id;
    v_escola_id := NEW.escola_id;
  END IF;

  FOR v_destino IN
    SELECT m.id
    FROM public.matriculas m
    WHERE m.escola_id = v_escola_id
      AND m.origem_transicao_matricula_id = v_matricula_id
  LOOP
    PERFORM public.sync_dependencias_academicas_transicao(
      v_escola_id,
      v_matricula_id,
      v_destino.id
    );
  END LOOP;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.trigger_sync_dependencias_exame_resultado() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.trigger_sync_dependencias_exame_resultado() TO service_role;

CREATE OR REPLACE FUNCTION klasse_private.pedagogical_grade_view_allowed(p_school uuid, p_matricula uuid, p_aluno uuid, p_turma uuid, p_ano integer)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE a jsonb;
BEGIN
 IF NOT klasse_private.pedagogical_domain_restricted(p_school) THEN RETURN true; END IF;
 a:=klasse_private.institutional_membership_authority(p_school);
 IF p_school IS DISTINCT FROM public.current_tenant_escola_id()
 OR a->>'user_id' IS DISTINCT FROM auth.uid()::text
 OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico'
 OR NOT coalesce(a->'capabilities' ? 'grades.read',false) THEN RETURN false; END IF;
 RETURN coalesce(cc_security.allowed_aluno(p_school,p_aluno) AND cc_security.allowed_turma(p_school,p_turma,p_ano)
 AND EXISTS(SELECT 1 FROM public.matriculas m JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
   JOIN public.anos_letivos y ON y.id=m.session_id AND y.escola_id=m.escola_id
   WHERE m.escola_id=p_school AND m.id=p_matricula AND m.aluno_id=p_aluno AND m.turma_id=p_turma
   AND m.ano_letivo=p_ano AND y.ano=p_ano AND t.ano_letivo=p_ano AND t.ano_letivo_id=y.id AND t.session_id=y.id),false);
END $function$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_grade_view_allowed(uuid,uuid,uuid,uuid,integer) TO authenticated,service_role;

CREATE OR REPLACE FUNCTION public.raa_lock_exam_session(p_escola_id uuid, p_sessao_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE state text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()
   AND eu.papel::text IN ('professor','secretaria','admin_secretaria','secretaria_financeiro','admin','admin_escola','staff_admin','diretor'))
   AND NOT (auth.uid() IS NULL AND coalesce(current_setting('role',true),'') IN ('service_role','none')) THEN
   RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT estado INTO state FROM public.exame_sessoes WHERE escola_id=p_escola_id AND id=p_sessao_id FOR SHARE;
 RETURN state;
END;
$function$;
REVOKE ALL ON FUNCTION public.raa_lock_exam_session(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.raa_lock_exam_session(uuid,uuid) TO service_role,authenticated;

CREATE OR REPLACE FUNCTION public.balcao_exam_progress(p_escola_id uuid, p_matricula_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE m public.matriculas%ROWTYPE; result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id AND eu.user_id=auth.uid()
   AND eu.papel::text IN ('admin','admin_escola','diretor','secretaria','admin_secretaria','secretaria_financeiro')) THEN
   RAISE EXCEPTION 'ACADEMIC_FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula_id AND escola_id=p_escola_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_SOURCE_NOT_FOUND' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('componentes',c.componentes,'pendencias_publicacao',x.pendencias,'participantes_pendentes',x.participantes) ORDER BY s.data_inicio,s.id),'[]'::jsonb) INTO result
 FROM (SELECT id,tipo,estado,data_inicio FROM public.exame_sessoes WHERE escola_id=p_escola_id AND turma_id=m.turma_id
   AND ano_letivo_id=m.session_id AND estado IN ('aberta','publicada') ORDER BY data_inicio DESC,id DESC LIMIT 50) s
 CROSS JOIN LATERAL(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'codigo',codigo,'nota_max',nota_max) ORDER BY codigo,id),'[]'::jsonb) componentes,count(*) n
   FROM public.exame_componentes WHERE escola_id=p_escola_id AND exame_sessao_id=s.id) c
 CROSS JOIN LATERAL(SELECT coalesce(sum(g.pendente),0)::int pendencias,coalesce(jsonb_agg(g.participante ORDER BY g.matricula_id,g.turma_disciplina_id) FILTER(WHERE g.pendente>0 AND g.matricula_id<>m.id),'[]'::jsonb) participantes FROM (
   SELECT r.matricula_id,r.turma_disciplina_id,
     jsonb_build_object('matricula_id',r.matricula_id,'disciplina_id',td.avaliacao_disciplina_id,
       'nome',coalesce(to_jsonb(al)->>'nome','Participante'),'disciplina_nome',dc.nome) AS participante,
     (c.n-count(DISTINCT r.exame_componente_id) FILTER(WHERE r.estado='validado')) AS pendente
   FROM public.exame_resultados r
   JOIN public.matriculas mr ON mr.id=r.matricula_id AND mr.escola_id=p_escola_id
   JOIN public.alunos al ON al.id=mr.aluno_id
   JOIN public.turma_disciplinas td ON td.id=r.turma_disciplina_id AND td.escola_id=p_escola_id
   JOIN public.disciplinas_catalogo dc ON dc.id=td.avaliacao_disciplina_id AND dc.escola_id=p_escola_id
   WHERE r.escola_id=p_escola_id AND r.exame_sessao_id=s.id AND r.estado<>'anulado'
   GROUP BY r.matricula_id,r.turma_disciplina_id,td.avaliacao_disciplina_id,al.id,dc.nome) g) x;
 RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION public.balcao_exam_progress(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.balcao_exam_progress(uuid,uuid) TO service_role,authenticated;

CREATE OR REPLACE FUNCTION internal.class_organization_non_document_evidence_v1(p_school uuid, p_matricula uuid, p_turma uuid, p_aluno uuid, p_ano integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM public.notas_avaliacoes WHERE matricula_id=p_matricula)
 OR EXISTS(SELECT 1 FROM public.lancamentos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.historico_snapshot_locks WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.historico_anos h WHERE h.escola_id=p_school AND
    (h.matricula_id=p_matricula OR (h.matricula_id IS NULL AND h.aluno_id=p_aluno AND h.turma_id=p_turma AND h.ano_letivo=p_ano)))
 OR EXISTS(SELECT 1 FROM public.reapreciacao_pedidos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.raa_indisciplina_eventos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.aluno_falta_justificacoes WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.melhoria_nota_pedidos WHERE matricula_id=p_matricula AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.dependencias_academicas_transicao d WHERE d.escola_id=p_school AND (d.matricula_origem_id=p_matricula OR d.matricula_destino_id=p_matricula))
 OR EXISTS(SELECT 1 FROM public.promocoes_com_pendencias d WHERE d.escola_id=p_school AND (d.matricula_origem_id=p_matricula OR d.matricula_destino_id=p_matricula))
 OR EXISTS(SELECT 1 FROM public.excecoes_pauta WHERE turma_id=p_turma AND escola_id=p_school)
 OR EXISTS(SELECT 1 FROM public.presencas_deprecated WHERE aluno_id=p_aluno AND turma_id=p_turma AND escola_id=p_school)
$function$;
REVOKE ALL ON FUNCTION internal.class_organization_non_document_evidence_v1(uuid,uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION internal.raa_exam_component_summary_v1(p_escola_id uuid, p_sessao_id uuid, p_matricula_id uuid, p_turma_disciplina_id uuid, p_dependencia_id uuid)
 RETURNS TABLE(total_componentes integer, componentes_completos integer, nota numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT count(DISTINCT ec.id)::integer,
        count(DISTINCT ec.id) FILTER (WHERE er.nota IS NOT NULL)::integer,
        sum(er.nota * ec.peso) FILTER (WHERE er.nota IS NOT NULL)
          / nullif(sum(ec.peso) FILTER (WHERE er.nota IS NOT NULL),0)
 FROM public.exame_componentes ec
 LEFT JOIN public.exame_resultados er
  ON er.escola_id=ec.escola_id AND er.exame_sessao_id=ec.exame_sessao_id
  AND er.exame_componente_id=ec.id AND er.matricula_id=p_matricula_id
  AND er.estado IN ('submetido','validado')
  AND (
    (p_dependencia_id IS NULL AND p_turma_disciplina_id IS NOT NULL
      AND er.dependencia_id IS NULL AND er.turma_disciplina_id=p_turma_disciplina_id)
    OR (p_dependencia_id IS NOT NULL AND p_turma_disciplina_id IS NULL
      AND er.dependencia_id=p_dependencia_id AND er.turma_disciplina_id IS NULL)
  )
 WHERE ec.escola_id=p_escola_id AND ec.exame_sessao_id=p_sessao_id
   AND ((p_dependencia_id IS NULL) <> (p_turma_disciplina_id IS NULL));
$function$;
REVOKE ALL ON FUNCTION internal.raa_exam_component_summary_v1(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

SET check_function_bodies=true;
-- Define reduced test scope policies; exact installed DP policy is pinned
-- by audit, not replaced or claimed homologated in this isolated fixture.
ALTER TABLE public.exame_resultados ENABLE ROW LEVEL SECURITY;
CREATE POLICY qa_exam_select ON public.exame_resultados FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
CREATE POLICY qa_exam_insert ON public.exame_resultados FOR INSERT TO authenticated WITH CHECK(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola');
CREATE POLICY qa_exam_update ON public.exame_resultados FOR UPDATE TO authenticated USING(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola')
 WITH CHECK(escola_id=public.current_tenant_escola_id() AND current_setting('qa.role',true)='admin_escola');
GRANT SELECT,INSERT,UPDATE ON public.exame_resultados TO authenticated;
GRANT SELECT ON public.exame_sessoes,public.exame_componentes,public.escola_users,public.turma_disciplinas,public.matriculas TO authenticated;

-- Historical physical record for already-transferred synthetic learner;
-- no claim about when that learner sat it. Separate PAP and dependency
-- fixtures are documentary identity only, not actual submissions.
DO $seed$
DECLARE s uuid:='00000000-0000-4000-8000-000000000001'; y uuid:='00000000-0000-4000-8000-000000000002';
 a uuid:='00000000-0000-4000-8000-000000000003'; old_m uuid:='00000000-0000-4000-8000-000000000006';
 old_student uuid; da uuid:='00000000-0000-4000-8000-000000000012';
 c uuid:='00000000-0000-4000-8000-000000000110'; m uuid:='00000000-0000-4000-8000-000000000111'; student uuid:='00000000-0000-4000-8000-000000000112';
 u uuid:='00000000-0000-4000-8000-000000000009'; day date:=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;
 hist uuid:='00000000-0000-4000-8000-000000000201'; hcomp uuid:='00000000-0000-4000-8000-000000000202';
 sess uuid:='00000000-0000-4000-8000-000000000203'; comp uuid:='00000000-0000-4000-8000-000000000204';
 pap uuid:='00000000-0000-4000-8000-000000000205'; papcomp uuid:='00000000-0000-4000-8000-000000000206';
 dep uuid:='00000000-0000-4000-8000-000000000207'; depsess uuid:='00000000-0000-4000-8000-000000000208';
 depcomp uuid:='00000000-0000-4000-8000-000000000209';
BEGIN
 SELECT aluno_id INTO old_student FROM public.matriculas WHERE id=old_m;
 INSERT INTO public.exame_sessoes VALUES
 (hist,s,y,a,'recurso','escrita','publicada',day-5,day-4,NULL,NULL),
 (sess,s,y,c,'recurso','escrita','aberta',day,day+1,NULL,NULL),
 (pap,s,y,NULL,'pap','juri','publicada',day-3,day-2,NULL,m),
 (depsess,s,y,NULL,'extraordinario','escrita','publicada',day-3,day-2,dep,NULL);
 INSERT INTO public.exame_componentes VALUES(hcomp,s,hist,'escrita',1,20),(comp,s,sess,'escrita',1,20),
 (papcomp,s,pap,'classificacao_juri',1,20),(depcomp,s,depsess,'escrita',1,20);
 INSERT INTO public.dependencias_academicas_transicao(matricula_destino_id,id,escola_id,aluno_id,historico_transitado_origem_id,status,exame_sessao_id)
 VALUES(m,dep,s,student,gen_random_uuid(),'activa',depsess);
 INSERT INTO public.exame_resultados(id,escola_id,matricula_id,aluno_id,exame_sessao_id,exame_componente_id,turma_disciplina_id,nota,estado,lancado_por)
 VALUES('00000000-0000-4000-8000-000000000210',s,old_m,old_student,hist,hcomp,da,12,'validado',u);
 INSERT INTO public.exame_resultados(id,escola_id,matricula_id,aluno_id,exame_sessao_id,exame_componente_id,nota,estado,lancado_por,alvo_pap)
 VALUES('00000000-0000-4000-8000-000000000211',s,m,student,pap,papcomp,15,'validado',u,true);
 INSERT INTO public.exame_resultados(id,escola_id,matricula_id,aluno_id,exame_sessao_id,exame_componente_id,nota,estado,lancado_por,dependencia_id)
 VALUES('00000000-0000-4000-8000-000000000212',s,m,student,depsess,depcomp,13,'validado',u,dep);
END $seed$;
CREATE TRIGGER a_00_lock_matricula_academic_evidence BEFORE INSERT OR UPDATE ON public.exame_resultados
 FOR EACH ROW EXECUTE FUNCTION public.lock_matricula_for_academic_evidence_v1();
CREATE TRIGGER trg_raa_assert_exam_result_context_v2 BEFORE INSERT OR UPDATE ON public.exame_resultados
 FOR EACH ROW EXECUTE FUNCTION public.raa_assert_exam_result_context_v2();
