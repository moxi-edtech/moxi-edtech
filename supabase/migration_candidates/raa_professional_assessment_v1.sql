-- CANDIDATE ONLY, after the three documentary/exam candidates and technical
-- regime/catalog candidates. No promotion until the legal policy and real
-- Storage/JWT/publication workflows are homologated.
BEGIN;
ALTER TABLE public.exame_sessoes ADD COLUMN pap_matricula_id uuid REFERENCES public.matriculas(id) ON DELETE RESTRICT,
 ADD COLUMN pap_acta jsonb,
 ADD COLUMN pap_policy_version_id uuid REFERENCES public.assessment_policy_versions(id) ON DELETE RESTRICT;
ALTER TABLE public.exame_sessoes DROP CONSTRAINT exame_sessoes_tipo_check;
ALTER TABLE public.exame_sessoes ADD CONSTRAINT exame_sessoes_tipo_check CHECK (tipo IN ('exame_nacional','recurso','extraordinario','pap')),
 ADD CONSTRAINT raa_pap_session_target_v1 CHECK (
  (tipo='pap' AND pap_matricula_id IS NOT NULL AND turma_id IS NULL AND dependencia_id IS NULL AND modalidade='simples' AND pap_policy_version_id IS NOT NULL)
  OR (tipo<>'pap' AND pap_matricula_id IS NULL AND pap_acta IS NULL AND pap_policy_version_id IS NULL)),
 ADD CONSTRAINT raa_pap_activation_gate_v1 CHECK (tipo<>'pap');
ALTER TABLE public.exame_componentes DROP CONSTRAINT exame_componentes_codigo_check;
ALTER TABLE public.exame_componentes ADD CONSTRAINT exame_componentes_codigo_check CHECK(codigo IN ('escrita','oral','pratica','classificacao_juri'));
ALTER TABLE public.exame_resultados ADD COLUMN alvo_pap boolean NOT NULL DEFAULT false;
ALTER TABLE public.exame_resultados DROP CONSTRAINT raa_exam_target_exclusive_v1;
ALTER TABLE public.exame_resultados ADD CONSTRAINT raa_exam_target_exclusive_v1 CHECK (
 (NOT alvo_pap AND ((dependencia_id IS NULL AND turma_disciplina_id IS NOT NULL)
 OR (dependencia_id IS NOT NULL AND turma_disciplina_id IS NULL)))
 OR (alvo_pap AND dependencia_id IS NULL AND turma_disciplina_id IS NULL)),
 ADD CONSTRAINT raa_pap_result_activation_gate_v1 CHECK (NOT alvo_pap);
CREATE UNIQUE INDEX raa_pap_result_unique_v1 ON public.exame_resultados(escola_id,exame_sessao_id,matricula_id,exame_componente_id) WHERE alvo_pap;
-- Conservative initial scope: one official act; formal correction/new attempt
-- must preserve the old act instead of silently overwriting it.
CREATE UNIQUE INDEX raa_pap_session_unique_v1 ON public.exame_sessoes(pap_matricula_id) WHERE tipo='pap';
CREATE POLICY raa_pap_session_boundary_v1 ON public.exame_sessoes AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING (tipo<>'pap') WITH CHECK(tipo<>'pap');
CREATE POLICY raa_pap_result_boundary_v1 ON public.exame_resultados AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING (NOT alvo_pap) WITH CHECK(NOT alvo_pap);
CREATE POLICY raa_pap_component_boundary_v1 ON public.exame_componentes AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING(codigo<>'classificacao_juri') WITH CHECK(codigo<>'classificacao_juri');
CREATE POLICY raa_pap_archive_boundary_v1 ON storage.objects AS RESTRICTIVE FOR ALL TO anon,authenticated
 USING(NOT(bucket_id='archive-retention' AND split_part(name,'/',2)='raa-professional'))
 WITH CHECK(NOT(bucket_id='archive-retention' AND split_part(name,'/',2)='raa-professional'));

CREATE FUNCTION internal.raa_pap_finalista_v1(p_matricula uuid,p_escola uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.matriculas m
 JOIN public.turmas t ON t.id=m.turma_id AND t.escola_id=m.escola_id
 WHERE m.id=p_matricula AND m.escola_id=p_escola AND m.ativo AND m.status='ativo'
 AND public.resolve_regime_academico(t.id)->>'modalidade_tecnica'='formacao_media_tecnica_regular'
 AND public.resolve_regime_academico(t.id)->>'etapa_terminal'='true')
$$;
REVOKE ALL ON FUNCTION internal.raa_pap_finalista_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Project/stage use the EXISTING curricular IDs, evaluation rows and marks.
-- This is a readiness projection, not a technical MFD or an approval.
CREATE FUNCTION internal.raa_professional_curricular_review_v1(p_escola uuid,p_matricula uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.matriculas%ROWTYPE; t public.turmas%ROWTYPE; profile jsonb; items jsonb; unresolved integer;
BEGIN
 PERFORM internal.raa_documentary_require_actor_v1(p_escola);
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula AND escola_id=p_escola;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_PROFESSIONAL_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO t FROM public.turmas WHERE id=m.turma_id AND escola_id=p_escola AND session_id=m.session_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_PROFESSIONAL_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 profile:=public.resolve_regime_academico(t.id);
 IF profile->>'modalidade_tecnica' IS DISTINCT FROM 'formacao_media_tecnica_regular' THEN
  RAISE EXCEPTION 'RAA_PROFESSIONAL_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 WITH links AS (
 SELECT td.id AS turma_disciplina_id,cm.id AS matriz_id,cm.disciplina_id,
        coalesce(td.avaliacao_disciplina_id,cm.avaliacao_disciplina_id,cm.disciplina_id) AS avaliacao_disciplina_id,
        ps.subject_type,cc.id AS curriculo_id
 FROM public.turma_disciplinas td
 LEFT JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola
  AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 LEFT JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola
  AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=m.session_id AND cc.status::text='published'
 LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=cm.preset_subject_id
  AND ps.preset_id=profile->>'curriculum_key' AND ps.is_active
  AND ps.grade_level=(profile->>'classe_num')||'ª Classe'
 WHERE td.escola_id=p_escola AND td.turma_id=t.id
 ), inspected AS (
 SELECT l.*, x.total,x.completas
 FROM links l
 CROSS JOIN LATERAL (
 SELECT count(*)::integer AS total,
 count(*) FILTER(WHERE n.id IS NOT NULL AND NOT coalesce(n.is_isento,false)
  AND n.valor>=0 AND n.valor<=a.nota_max)::integer AS completas
 FROM public.avaliacoes a
 LEFT JOIN public.notas n ON n.avaliacao_id=a.id AND n.matricula_id=m.id AND n.escola_id=p_escola
 WHERE a.escola_id=p_escola AND a.turma_disciplina_id=l.turma_disciplina_id AND a.ano_letivo=m.ano_letivo
 ) x
 ), missing_links AS (
 SELECT cm.id AS matriz_id,cm.disciplina_id,cc.id AS curriculo_id,ps.subject_type
 FROM public.curso_matriz cm
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=p_escola
  AND cc.curso_id=t.curso_id AND cc.ano_letivo_id=m.session_id AND cc.status::text='published'
 JOIN public.curriculum_preset_subjects ps ON ps.id=cm.preset_subject_id
  AND ps.preset_id=profile->>'curriculum_key' AND ps.is_active
  AND ps.grade_level=(profile->>'classe_num')||'ª Classe'
 WHERE cm.escola_id=p_escola AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
 AND ps.subject_type IN ('projeto','estagio')
 AND NOT EXISTS(SELECT 1 FROM links l WHERE l.matriz_id=cm.id AND l.curriculo_id=cc.id)
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('turma_disciplina_id',turma_disciplina_id,'matriz_id',matriz_id,
  'disciplina_id',disciplina_id,'curriculo_id',curriculo_id,'tipo',subject_type,
  'avaliacoes',total,'notas_registadas',completas,
  'estado',CASE WHEN total=0 OR completas<>total THEN 'pendente_registos' ELSE 'registos_disponiveis' END)
  ORDER BY turma_disciplina_id) FILTER(WHERE curriculo_id IS NOT NULL AND subject_type IN ('projeto','estagio')),'[]'::jsonb)
 || (SELECT coalesce(jsonb_agg(jsonb_build_object('turma_disciplina_id',NULL,'matriz_id',matriz_id,'disciplina_id',disciplina_id,
 'curriculo_id',curriculo_id,'tipo',subject_type,'avaliacoes',0,'notas_registadas',0,'estado','sem_vinculo') ORDER BY matriz_id),'[]'::jsonb) FROM missing_links),
 count(*) FILTER(WHERE curriculo_id IS NULL OR subject_type IS NULL)::integer + (SELECT count(*)::integer FROM missing_links)
 INTO items,unresolved FROM inspected;
 RETURN jsonb_build_object('regime',profile,'componentes',items,'vinculos_por_reconciliar',unresolved,
  'politica','pendente_homologacao_tecnica','autoriza_conclusao',false);
END $$;
REVOKE ALL ON FUNCTION internal.raa_professional_curricular_review_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- The official jury classification is recorded as a single consolidated
-- component, NOT calculated from assumed weights or a general cut-off.
-- Publication remains gated. The archive object represents the signed act
-- containing the report, defense, professional performance and jury decision.
-- A server-side bytes verifier / trusted act reviewer must precede this writer.
-- Normative policy is selected by the server for the actual date of the act.
-- The school never chooses a version or requests a per-student approval.
CREATE FUNCTION internal.raa_pap_policy_candidates_v1(p_data date)
RETURNS SETOF public.assessment_policy_versions
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT p.* FROM public.assessment_policy_versions p
 WHERE p.key='raa.pap.formacao_media_tecnica'
 AND p.regulatory_profile='formacao_media_tecnica_regular'
 AND p.education_level='secundario' AND p.status='approved'
 AND p.source_document_id IS NOT NULL AND nullif(btrim(p.source_reference),'') IS NOT NULL
 AND p.effective_from<=p_data AND (p.effective_until IS NULL OR p.effective_until>=p_data)
$$;
REVOKE ALL ON FUNCTION internal.raa_pap_policy_candidates_v1(date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION internal.raa_pap_act_snapshot_v1(p_escola uuid,p_matricula uuid,p_sessao uuid,
 p_object uuid,p_version text,p_sha256 text,p_referencia text,p_data date,p_decisao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; o storage.objects%ROWTYPE; k text; p public.assessment_policy_versions%ROWTYPE; n integer;
BEGIN
 a:=internal.raa_documentary_require_actor_v1(p_escola);
 IF NOT internal.raa_pap_finalista_v1(p_matricula,p_escola) OR p_sessao IS NULL OR p_object IS NULL
 OR p_version IS NULL OR p_sha256 IS NULL OR p_sha256 !~ '^[a-f0-9]{64}$'
 OR length(btrim(coalesce(p_referencia,''))) NOT BETWEEN 8 AND 200
 OR p_data IS NULL OR p_data>(now() AT TIME ZONE 'Africa/Luanda')::date
 OR p_decisao IS NULL OR p_decisao NOT IN ('aprovado','reprovado')
 THEN RAISE EXCEPTION 'RAA_PAP_ACT_INVALID' USING ERRCODE='23514'; END IF;
 -- Only a version approved in the existing normative registry is eligible.
 SELECT count(*)::integer INTO n FROM internal.raa_pap_policy_candidates_v1(p_data);
 IF n<>1 THEN RAISE EXCEPTION 'RAA_PAP_POLICY_NOT_APPROVED' USING ERRCODE='23514'; END IF;
 SELECT av.* INTO p FROM public.assessment_policy_versions av
 JOIN internal.raa_pap_policy_candidates_v1(p_data) eligible ON eligible.id=av.id FOR SHARE OF av;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_PAP_POLICY_NOT_APPROVED' USING ERRCODE='23514'; END IF;
 k:=p_escola::text||'/raa-professional/v1/'||p_matricula::text||'/'||p_sessao::text||'/acta/'||p_sha256;
 SELECT * INTO o FROM storage.objects WHERE id=p_object AND bucket_id='archive-retention'
  AND name=k AND version=p_version AND NOT is_delete_marker
  AND metadata->>'mimetype'='application/pdf' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_PAP_ACT_ARCHIVE_MISMATCH' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('object_id',o.id,'version',o.version,'sha256',p_sha256,'referencia',btrim(p_referencia),
  'data_realizacao',p_data,'policy_version_id',p.id,'politica_versao',p.version,'politica_referenciada',p.source_reference,'policy_source_document_id',p.source_document_id,'decisao_registada',p_decisao,'conferido_por',a);
END $$;
REVOKE ALL ON FUNCTION internal.raa_pap_act_snapshot_v1(uuid,uuid,uuid,uuid,text,text,text,date,text) FROM PUBLIC,anon,authenticated,service_role;

-- Existing exam writer/trigger contract, with an isolated third target.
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
$function$
;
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
$function$
;
CREATE OR REPLACE FUNCTION public.trigger_sync_dependencias_exame_sessao()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_item record;
BEGIN
  IF NEW.tipo='pap' THEN RETURN NEW; END IF;
  IF OLD.estado IS NOT DISTINCT FROM NEW.estado THEN
    RETURN NEW;
  END IF;

  IF NEW.estado NOT IN ('publicada','encerrada','cancelada') THEN
    RETURN NEW;
  END IF;

  FOR v_item IN
    SELECT DISTINCT
      er.escola_id,
      er.matricula_id,
      m.id AS matricula_destino_id
    FROM public.exame_resultados er
    JOIN public.matriculas m
      ON m.escola_id = er.escola_id
     AND m.origem_transicao_matricula_id = er.matricula_id
    WHERE er.exame_sessao_id = NEW.id
      AND er.dependencia_id IS NULL
  LOOP
    PERFORM public.sync_dependencias_academicas_transicao(
      v_item.escola_id,
      v_item.matricula_id,
      v_item.matricula_destino_id
    );
  END LOOP;

  RETURN NEW;
END;
$function$
;
CREATE FUNCTION internal.raa_pap_component_guard_v1() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s public.exame_sessoes%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' AND (OLD.codigo='classificacao_juri' OR EXISTS(SELECT 1 FROM public.exame_sessoes WHERE id=OLD.exame_sessao_id AND tipo='pap')) THEN
  RAISE EXCEPTION 'RAA_PAP_COMPONENT_IMMUTABLE' USING ERRCODE='23514'; END IF;
 SELECT * INTO s FROM public.exame_sessoes WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.exame_sessao_id ELSE NEW.exame_sessao_id END;
 IF TG_OP='DELETE' THEN
  IF s.tipo='pap' THEN RAISE EXCEPTION 'RAA_PAP_COMPONENT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF (coalesce(s.tipo,'')='pap') IS DISTINCT FROM (NEW.codigo='classificacao_juri')
 OR (s.tipo='pap' AND (NEW.escola_id IS DISTINCT FROM s.escola_id OR NEW.peso<>1 OR NEW.nota_max<>20 OR TG_OP='UPDATE'))
 THEN RAISE EXCEPTION 'RAA_PAP_COMPONENT_INVALID' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER raa_pap_component_guard_v1 BEFORE INSERT OR UPDATE OR DELETE ON public.exame_componentes FOR EACH ROW EXECUTE FUNCTION internal.raa_pap_component_guard_v1();

CREATE FUNCTION internal.raa_pap_session_guard_v1() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.tipo='pap' THEN RAISE EXCEPTION 'RAA_PAP_SESSION_IMMUTABLE' USING ERRCODE='23514'; END IF;
  RETURN OLD;
 END IF;
 IF OLD.tipo='pap' OR NEW.tipo='pap' THEN
 IF (OLD.id,OLD.escola_id,OLD.ano_letivo_id,OLD.tipo,OLD.pap_matricula_id,OLD.pap_acta,OLD.pap_policy_version_id)
 IS DISTINCT FROM (NEW.id,NEW.escola_id,NEW.ano_letivo_id,NEW.tipo,NEW.pap_matricula_id,NEW.pap_acta,NEW.pap_policy_version_id)
 OR OLD.estado<>'aberta' OR NEW.estado<>'publicada'
 THEN RAISE EXCEPTION 'RAA_PAP_SESSION_IMMUTABLE' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER raa_pap_session_guard_v1 BEFORE UPDATE OR DELETE ON public.exame_sessoes FOR EACH ROW EXECUTE FUNCTION internal.raa_pap_session_guard_v1();

-- Published PAP must be the exact consolidated, validated result of this act.
-- This assertion runs even for a privileged writer at transaction end.
CREATE FUNCTION internal.raa_pap_publication_check_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.exame_sessoes%ROWTYPE; n integer;
BEGIN
 SELECT * INTO s FROM public.exame_sessoes WHERE id=NEW.id;
 IF NOT FOUND OR s.tipo<>'pap' OR s.estado<>'publicada' THEN RETURN NEW; END IF;
 IF jsonb_typeof(s.pap_acta) IS DISTINCT FROM 'object'
 OR s.pap_acta->>'data_realizacao' IS DISTINCT FROM s.data_inicio::text
 OR s.data_inicio IS DISTINCT FROM s.data_fim
 OR (SELECT count(*) FROM internal.raa_pap_policy_candidates_v1(s.data_inicio))<>1
 OR s.pap_acta->>'policy_version_id' IS DISTINCT FROM s.pap_policy_version_id::text
 OR NOT EXISTS (SELECT 1 FROM public.assessment_policy_versions p WHERE p.id=s.pap_policy_version_id AND p.status='approved' AND p.key='raa.pap.formacao_media_tecnica' AND p.regulatory_profile='formacao_media_tecnica_regular' AND p.education_level='secundario' AND p.effective_from<=s.data_inicio AND (p.effective_until IS NULL OR p.effective_until>=s.data_inicio) AND p.source_document_id IS NOT NULL AND p.source_document_id::text=s.pap_acta->>'policy_source_document_id' AND p.version=s.pap_acta->>'politica_versao' AND p.source_reference=s.pap_acta->>'politica_referenciada')
 OR s.pap_acta->>'decisao_registada' IS NULL OR s.pap_acta->>'decisao_registada' NOT IN ('aprovado','reprovado')
 OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id='archive-retention'
 AND o.id=(s.pap_acta->>'object_id')::uuid AND o.version=s.pap_acta->>'version'
 AND NOT o.is_delete_marker AND o.name=s.escola_id::text||'/raa-professional/v1/'||
 s.pap_matricula_id::text||'/'||s.id::text||'/acta/'||(s.pap_acta->>'sha256'))
 THEN RAISE EXCEPTION 'RAA_PAP_ACT_REQUIRED' USING ERRCODE='23514'; END IF;
 SELECT count(*)::integer INTO n FROM public.exame_resultados r
 JOIN public.exame_componentes c ON c.id=r.exame_componente_id AND c.escola_id=r.escola_id AND c.exame_sessao_id=r.exame_sessao_id
 JOIN public.matriculas m ON m.id=r.matricula_id AND m.escola_id=r.escola_id AND m.aluno_id=r.aluno_id
 WHERE r.escola_id=s.escola_id AND r.exame_sessao_id=s.id AND r.matricula_id=s.pap_matricula_id
 AND r.alvo_pap AND r.estado='validado' AND r.nota BETWEEN 0 AND c.nota_max
 AND c.codigo='classificacao_juri' AND c.peso=1 AND c.nota_max=20 AND m.session_id=s.ano_letivo_id;
 IF n<>1 OR (SELECT count(*) FROM public.exame_componentes WHERE exame_sessao_id=s.id)<>1
 OR (SELECT count(*) FROM public.exame_resultados WHERE exame_sessao_id=s.id)<>1
 THEN RAISE EXCEPTION 'RAA_PAP_VALIDATED_RESULT_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION internal.raa_pap_publication_check_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE CONSTRAINT TRIGGER raa_pap_publication_check_v1 AFTER INSERT OR UPDATE OF estado ON public.exame_sessoes
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.tipo='pap' AND NEW.estado='publicada')
 EXECUTE FUNCTION internal.raa_pap_publication_check_v1();

CREATE FUNCTION internal.raa_pap_result_delete_guard_v1() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.alvo_pap THEN RAISE EXCEPTION 'RAA_PAP_RESULT_IMMUTABLE' USING ERRCODE='23514'; END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER raa_pap_result_delete_guard_v1 BEFORE DELETE ON public.exame_resultados FOR EACH ROW EXECUTE FUNCTION internal.raa_pap_result_delete_guard_v1();

-- Private candidate writer: atomically record and publish the consolidated
-- classification from the reviewed act. No diploma, progression or grade
-- mutation, no public RPC, no approval inferred from the numeric mark.
CREATE FUNCTION internal.raa_publish_pap_act_v1(p_escola uuid,p_matricula uuid,p_sessao uuid,
 p_object uuid,p_version text,p_sha256 text,p_referencia text,p_data date,p_decisao text,p_nota numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a uuid; m public.matriculas%ROWTYPE; s public.exame_sessoes%ROWTYPE; acta jsonb; cid uuid; grade numeric;
BEGIN
 a:=internal.raa_documentary_require_actor_v1(p_escola);
 IF p_nota IS NULL OR p_nota<0 OR p_nota>20 THEN RAISE EXCEPTION 'RAA_PAP_GRADE_INVALID' USING ERRCODE='23514'; END IF;
 SELECT * INTO m FROM public.matriculas WHERE id=p_matricula AND escola_id=p_escola FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'RAA_PAP_CONTEXT_INVALID' USING ERRCODE='23514'; END IF;
 IF p_data IS NULL OR p_data>(now() AT TIME ZONE 'Africa/Luanda')::date
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=m.session_id AND y.escola_id=p_escola
  AND y.ano=m.ano_letivo AND p_data BETWEEN y.data_inicio AND y.data_fim)
 THEN RAISE EXCEPTION 'RAA_PAP_ACT_DATE_INVALID' USING ERRCODE='23514'; END IF;
 acta:=internal.raa_pap_act_snapshot_v1(p_escola,p_matricula,p_sessao,p_object,p_version,p_sha256,p_referencia,p_data,p_decisao);
 SELECT * INTO s FROM public.exame_sessoes WHERE pap_matricula_id=m.id AND tipo='pap' FOR UPDATE;
 IF FOUND THEN
  SELECT nota INTO grade FROM public.exame_resultados WHERE escola_id=p_escola AND exame_sessao_id=s.id
    AND matricula_id=m.id AND alvo_pap AND estado='validado';
  IF s.id IS DISTINCT FROM p_sessao OR s.escola_id IS DISTINCT FROM p_escola OR s.estado<>'publicada'
   OR (s.pap_acta-'conferido_por') IS DISTINCT FROM (acta-'conferido_por') OR grade IS DISTINCT FROM p_nota
  THEN RAISE EXCEPTION 'RAA_PAP_FORMAL_CORRECTION_REQUIRED' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('sessao_id',s.id,'estado','publicada','reused',true,'autoriza_conclusao',false);
 END IF;
 INSERT INTO public.exame_sessoes(id,escola_id,ano_letivo_id,turma_id,tipo,modalidade,estado,data_inicio,data_fim,created_by,pap_matricula_id,pap_acta,pap_policy_version_id)
 VALUES(p_sessao,p_escola,m.session_id,NULL,'pap','simples','aberta',p_data,
 p_data,a,m.id,acta,(acta->>'policy_version_id')::uuid);
 INSERT INTO public.exame_componentes(escola_id,exame_sessao_id,codigo,peso,nota_max)
 VALUES(p_escola,p_sessao,'classificacao_juri',1,20) RETURNING id INTO cid;
 INSERT INTO public.exame_resultados(escola_id,exame_sessao_id,exame_componente_id,matricula_id,aluno_id,estado,nota,lancado_por,lancado_em,alvo_pap)
 VALUES(p_escola,p_sessao,cid,m.id,m.aluno_id,'submetido',p_nota,a,now(),true);
 UPDATE public.exame_resultados SET estado='validado',updated_by=a WHERE exame_sessao_id=p_sessao AND alvo_pap AND escola_id=p_escola;
 UPDATE public.exame_sessoes SET estado='publicada',updated_at=now(),updated_by=a WHERE id=p_sessao AND escola_id=p_escola;
 RETURN jsonb_build_object('sessao_id',p_sessao,'estado','publicada','autoriza_conclusao',false);
END $$;
REVOKE ALL ON FUNCTION internal.raa_publish_pap_act_v1(uuid,uuid,uuid,uuid,text,text,text,date,text,numeric),
 internal.raa_pap_component_guard_v1(),internal.raa_pap_session_guard_v1(),internal.raa_pap_result_delete_guard_v1()
 FROM PUBLIC,anon,authenticated,service_role;

-- A single scoped read for the existing Balcao, no extra workflow or policy picker.
-- Never expose act object keys, jury PII, or generic policy drafts.
CREATE FUNCTION internal.raa_professional_balcao_status_v1(p_escola uuid,p_matricula uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE review jsonb; p_count integer; s public.exame_sessoes%ROWTYPE; grade numeric;
 today date:=(now() AT TIME ZONE 'Africa/Luanda')::date; blocked boolean;
BEGIN
 review:=internal.raa_professional_curricular_review_v1(p_escola,p_matricula);
 SELECT count(*)::integer INTO p_count FROM internal.raa_pap_policy_candidates_v1(today);
 SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE
 (conrelid='public.exame_sessoes'::regclass AND conname='raa_pap_activation_gate_v1') OR
 (conrelid='public.exame_resultados'::regclass AND conname='raa_pap_result_activation_gate_v1')) INTO blocked;
 SELECT * INTO s FROM public.exame_sessoes WHERE escola_id=p_escola AND pap_matricula_id=p_matricula AND tipo='pap' AND estado='publicada';
 IF FOUND THEN
 SELECT r.nota INTO grade FROM public.exame_resultados r WHERE r.escola_id=p_escola AND r.matricula_id=p_matricula
 AND r.exame_sessao_id=s.id AND r.alvo_pap AND r.estado='validado';
 END IF;
 RETURN review || jsonb_build_object('pap',jsonb_build_object(
 'estado',CASE WHEN s.id IS NOT NULL AND grade IS NOT NULL THEN 'publicada'
 WHEN review#>>'{regime,etapa_terminal}' IS DISTINCT FROM 'true' THEN 'nao_aplicavel'
 WHEN p_count<>1 THEN 'politica_indisponivel'
 ELSE 'aguarda_activacao' END,
 'nota',grade,'decisao',CASE WHEN grade IS NOT NULL THEN s.pap_acta->>'decisao_registada' ELSE NULL END,
 'activacao_bloqueada',blocked));
END $$;
REVOKE ALL ON FUNCTION internal.raa_professional_balcao_status_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION internal.raa_professional_balcao_status_v1(uuid,uuid) TO authenticated;
CREATE FUNCTION public.raa_professional_balcao_status_v1(p_escola uuid,p_matricula uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT internal.raa_professional_balcao_status_v1(p_escola,p_matricula)
$$;
REVOKE ALL ON FUNCTION public.raa_professional_balcao_status_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.raa_professional_balcao_status_v1(uuid,uuid) TO authenticated;

COMMIT;
