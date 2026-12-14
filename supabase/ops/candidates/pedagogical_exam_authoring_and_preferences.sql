-- Forward-only canonical writer reconciliation. No gate activation, policy or raw grants.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regprocedure('klasse_private.has_academic_capability(uuid,text)') IS NOT NULL
 OR to_regprocedure('klasse_private.pedagogical_read_boundary_ready()') IS NULL
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('provas_private.provas_mutar(uuid,uuid,integer,text,jsonb)')) IS DISTINCT FROM '3058f0de1ef966de8fb1cf4cd6f4f1aa'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('provas_destinatarios(uuid,uuid,integer,text,uuid[],uuid,integer,integer)')) IS DISTINCT FROM 'c08c09ed2a492c5888197ce17f4af30c'
 OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_save_academic_preferences_v1(uuid,text,integer,text,jsonb,uuid,boolean,boolean)')) IS DISTINCT FROM '444e9a1557d2035afb51eee1f07141ec'
 THEN RAISE EXCEPTION 'PEDAGOGICAL_FULL_WRITERS_BASELINE_CHANGED'; END IF;
 IF NOT klasse_private.pedagogical_read_boundary_ready() THEN
  RAISE EXCEPTION 'PEDAGOGICAL_PRIVATE_BOUNDARY_NOT_READY'; END IF;
END $preflight$;
CREATE FUNCTION klasse_private.has_academic_capability(p_school uuid,p_cap text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $cap$
 SELECT coalesce(p_school=public.current_tenant_escola_id()
   AND p_cap IN ('academic.settings.manage','academic.close','exams.author','exams.distribute','exams.print','documents.academic.issue','documents.academic.read')
   AND a->>'user_id'=auth.uid()::text AND a->>'school_id'=p_school::text
   AND a->>'membership_role'='diretor_pedagogico' AND a->'capabilities' ? p_cap,false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$cap$;
REVOKE ALL ON FUNCTION klasse_private.has_academic_capability(uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.has_academic_capability(uuid,text) TO authenticated;
-- Boolean only. Exact year/matrix/trimester and polo, with active/open checks for writes.
CREATE FUNCTION klasse_private.pedagogical_exam_context(p_school uuid,p_year uuid,p_matrix uuid,p_trimester integer,p_write boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $scope$
 SELECT coalesce(klasse_private.has_academic_capability(p_school,CASE WHEN p_write THEN 'exams.author' ELSE 'exams.distribute' END)
 AND EXISTS(
  SELECT 1 FROM public.turmas t
  JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id
  JOIN public.curso_matriz cm ON cm.id=p_matrix AND cm.escola_id=t.escola_id AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cm.ativo
  JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=y.id AND cc.status='published'
  JOIN public.periodos_letivos pl ON pl.escola_id=t.escola_id AND pl.ano_letivo_id=y.id AND pl.tipo='TRIMESTRE' AND pl.numero=p_trimester
  JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id AND td.curso_matriz_id=cm.id
  WHERE t.escola_id=p_school AND y.id=p_year AND t.ano_letivo_id=y.id AND t.ano_letivo=y.ano
   AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
   AND (cm.periodos_ativos IS NULL OR p_trimester=ANY(cm.periodos_ativos))
   AND (td.periodos_ativos IS NULL OR p_trimester=ANY(td.periodos_ativos))
   AND (NOT p_write OR (y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'))
 ),false)
$scope$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_exam_context(uuid,uuid,uuid,integer,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_exam_context(uuid,uuid,uuid,integer,boolean) TO authenticated;

-- Called only inside the canonical definer writer. Lock the source year/classes
-- before rechecking, so a concurrent closure cannot race an authoring decision.
CREATE FUNCTION klasse_private.assert_pedagogical_exam_write_context(p_school uuid,p_year uuid,p_matrix uuid,p_trimester integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $lock$
BEGIN
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school FOR SHARE;
 PERFORM 1 FROM public.turmas t
 JOIN public.curso_matriz cm ON cm.id=p_matrix AND cm.escola_id=t.escola_id
   AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 WHERE t.escola_id=p_school AND t.session_id=p_year
   AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
 ORDER BY t.id FOR SHARE OF t;
 IF NOT klasse_private.pedagogical_exam_context(p_school,p_year,p_matrix,p_trimester,true) THEN
  RAISE EXCEPTION 'pedagogical_exam_scope_forbidden' USING ERRCODE='42501';
 END IF;
END $lock$;
REVOKE ALL ON FUNCTION klasse_private.assert_pedagogical_exam_write_context(uuid,uuid,uuid,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION provas_private.provas_mutar(p_escola uuid, p_id uuid, p_versao integer, p_acao text, p_dados jsonb)
 RETURNS provas_pedagogicas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE r public.provas_pedagogicas; v_actor uuid:=auth.uid();
 v_admin boolean; v_prof boolean; v_review boolean; v_author boolean; v_body jsonb; v_context record; v_date date; v_time time without time zone;
BEGIN
 v_admin:=provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']);
 v_prof:=provas_private.provas_papel(p_escola,ARRAY['professor']);
 v_review:=provas_private.pedagogical_review_allowed(p_escola);
 v_author:=klasse_private.has_academic_capability(p_escola,'exams.author');
 IF v_review AND NOT v_author AND NOT v_admin AND (p_acao IS NULL OR p_acao NOT IN ('aprovar','devolver')) THEN
  RAISE EXCEPTION 'pedagogical_review_only' USING ERRCODE='42501';
 END IF;
 v_admin:=v_admin OR v_review OR v_author;
 IF v_actor IS NULL OR NOT(v_admin OR v_prof) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_acao IS NULL OR p_acao NOT IN ('criar','guardar','submeter','aprovar','devolver','arquivar','duplicar') THEN RAISE EXCEPTION 'invalid_action' USING ERRCODE='22023'; END IF;
 IF p_acao<>'criar' THEN
   SELECT * INTO r FROM public.provas_pedagogicas WHERE id=p_id AND escola_id=p_escola FOR UPDATE;
   IF NOT FOUND OR NOT(v_admin OR (v_prof AND (r.autor_tipo='sistema' OR r.autor_id IS NOT DISTINCT FROM v_actor)
      AND provas_private.provas_professor_atribuido(r.escola_id,r.ano_letivo_id,r.curso_matriz_id,r.trimestre))) THEN
     RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
   END IF;
   -- Shared system exams can be edited/submitted, never archived or cloned by a teacher.
   IF NOT v_admin AND r.autor_tipo='sistema' AND p_acao NOT IN ('guardar','submeter') THEN
     RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
   END IF;
   IF v_review AND NOT v_author AND r.estado<>'em_revisao' THEN RAISE EXCEPTION 'pedagogical_review_requires_submission' USING ERRCODE='42501'; END IF;
   IF v_author THEN PERFORM klasse_private.assert_pedagogical_exam_write_context(p_escola,r.ano_letivo_id,r.curso_matriz_id,r.trimestre); END IF;
   IF p_versao IS DISTINCT FROM r.versao THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001'; END IF;
 ELSE
   IF p_id IS NOT NULL OR p_versao IS NOT NULL THEN RAISE EXCEPTION 'invalid_id' USING ERRCODE='22023'; END IF;
 END IF;
 IF p_acao IN ('criar','guardar') THEN
   IF p_acao='guardar' AND r.estado<>'rascunho' THEN RAISE EXCEPTION 'invalid_state' USING ERRCODE='22023'; END IF;
   IF jsonb_typeof(p_dados) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'invalid_data' USING ERRCODE='22023'; END IF;
   SELECT * INTO v_context FROM provas_private.provas_opcoes(p_escola,(p_dados->>'ano_letivo_id')::uuid,(p_dados->>'curso_matriz_id')::uuid) o
   WHERE o.curso_matriz_id=(p_dados->>'curso_matriz_id')::uuid AND o.trimestre=(p_dados->>'trimestre')::integer;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   IF v_author THEN PERFORM klasse_private.assert_pedagogical_exam_write_context(p_escola,v_context.ano_letivo_id,v_context.curso_matriz_id,v_context.trimestre); END IF;
   -- A teacher must not move a shared import into another class, discipline, year or trimester.
   IF p_acao='guardar' AND NOT v_admin AND r.autor_tipo='sistema' AND
      (v_context.ano_letivo_id IS DISTINCT FROM r.ano_letivo_id OR
       v_context.curso_matriz_id IS DISTINCT FROM r.curso_matriz_id OR
       v_context.trimestre IS DISTINCT FROM r.trimestre) THEN
     RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501';
   END IF;
   IF p_dados ? 'apresentacao' AND (jsonb_typeof(p_dados->'apresentacao') IS DISTINCT FROM 'string' OR p_dados->>'apresentacao' NOT IN ('automatica','compacta','espacosa')) THEN RAISE EXCEPTION 'invalid_apresentacao' USING ERRCODE='22023'; END IF;
   -- Omitted fields retain the saved schedule; explicit null clears it.
   IF p_dados ? 'data_realizacao' THEN
     IF jsonb_typeof(p_dados->'data_realizacao') NOT IN ('null','string') OR (p_dados->>'data_realizacao' IS NOT NULL AND p_dados->>'data_realizacao' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END IF;
     BEGIN v_date:=(p_dados->>'data_realizacao')::date;
     EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END;
     IF v_date NOT BETWEEN DATE '1900-01-01' AND DATE '2200-12-31' THEN RAISE EXCEPTION 'invalid_exam_date' USING ERRCODE='22023'; END IF;
   ELSE v_date:=r.data_realizacao; END IF;
   IF p_dados ? 'hora_inicio' THEN
     IF jsonb_typeof(p_dados->'hora_inicio') NOT IN ('null','string') OR (p_dados->>'hora_inicio' IS NOT NULL AND p_dados->>'hora_inicio' !~ '^([01][0-9]|2[0-3]):[0-5][0-9](:00)?$') THEN RAISE EXCEPTION 'invalid_exam_time' USING ERRCODE='22023'; END IF;
     v_time:=(p_dados->>'hora_inicio')::time;
   ELSE v_time:=r.hora_inicio; END IF;
   IF v_date IS NULL AND v_time IS NOT NULL THEN RAISE EXCEPTION 'invalid_exam_time' USING ERRCODE='22023'; END IF;
   v_body:=p_dados->'conteudo';
   PERFORM provas_private.provas_validar_blocos(v_body);
   IF p_acao='criar' THEN
     INSERT INTO public.provas_pedagogicas(escola_id,autor_id,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo,data_realizacao,hora_inicio)
     VALUES(p_escola,v_actor,v_context.ano_letivo_id,v_context.curso_matriz_id,coalesce(p_dados->>'tipo_prova','trimestral'),coalesce(p_dados->>'apresentacao','automatica'),p_dados->>'titulo',v_context.classe,v_context.disciplina,v_context.ano_lectivo,v_context.trimestre,(p_dados->>'duracao')::smallint,p_dados->>'serie',v_body,v_date,v_time) RETURNING * INTO r;
   ELSE
     UPDATE public.provas_pedagogicas SET ano_letivo_id=v_context.ano_letivo_id,curso_matriz_id=v_context.curso_matriz_id,tipo_prova=coalesce(p_dados->>'tipo_prova','trimestral'),apresentacao=coalesce(p_dados->>'apresentacao',r.apresentacao),titulo=p_dados->>'titulo',classe=v_context.classe,disciplina=v_context.disciplina,ano_lectivo=v_context.ano_lectivo,trimestre=v_context.trimestre,duracao=(p_dados->>'duracao')::smallint,serie=p_dados->>'serie',conteudo=v_body,data_realizacao=v_date,hora_inicio=v_time,versao=versao+1,atualizado_em=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
   END IF;
 ELSIF p_acao='duplicar' THEN
   SELECT * INTO v_context FROM provas_private.provas_opcoes(p_escola,r.ano_letivo_id,r.curso_matriz_id) o WHERE o.trimestre=r.trimestre;
   IF NOT FOUND THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   INSERT INTO public.provas_pedagogicas(escola_id,autor_id,ano_letivo_id,curso_matriz_id,tipo_prova,apresentacao,titulo,classe,disciplina,ano_lectivo,trimestre,duracao,serie,conteudo)
   VALUES(p_escola,v_actor,v_context.ano_letivo_id,v_context.curso_matriz_id,r.tipo_prova,r.apresentacao,r.titulo,v_context.classe,v_context.disciplina,v_context.ano_lectivo,v_context.trimestre,r.duracao,r.serie,r.conteudo) RETURNING * INTO r;
 ELSE
   IF p_acao IN ('submeter','aprovar') AND NOT EXISTS(SELECT 1 FROM provas_private.provas_opcoes(p_escola,r.ano_letivo_id,r.curso_matriz_id) o WHERE o.trimestre=r.trimestre) THEN RAISE EXCEPTION 'invalid_academic_context' USING ERRCODE='42501'; END IF;
   IF p_acao IN ('submeter','aprovar') AND (
     NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.conteudo) x WHERE x->>'tipo' NOT IN ('grupo','texto')) OR EXISTS (
       WITH blocks AS (SELECT b,n FROM jsonb_array_elements(r.conteudo) WITH ORDINALITY AS q(b,n))
       SELECT 1 FROM blocks g WHERE g.b->>'tipo'='grupo' AND NOT EXISTS (
         SELECT 1 FROM blocks q WHERE q.n>g.n AND q.n<coalesce((SELECT min(h.n) FROM blocks h WHERE h.n>g.n AND h.b->>'tipo'='grupo'),9223372036854775807::bigint) AND q.b->>'tipo' NOT IN ('grupo','texto')
       )
     )
   ) THEN RAISE EXCEPTION 'empty_exam_group' USING ERRCODE='22023'; END IF;
   IF p_acao='submeter' AND r.estado='rascunho' AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.conteudo) x WHERE x->>'tipo' NOT IN ('grupo','texto')) THEN r.estado:='em_revisao';
   ELSIF p_acao='aprovar' AND v_admin AND r.estado IN ('rascunho','em_revisao') THEN r.estado:='aprovada'; r.aprovado_por:=v_actor; r.aprovado_em:=clock_timestamp();
   ELSIF p_acao='devolver' AND v_admin AND r.estado='em_revisao' THEN r.estado:='rascunho';
   ELSIF p_acao='arquivar' AND (v_admin OR r.estado='rascunho') AND r.estado IN ('rascunho','aprovada') THEN r.estado:='arquivada';
   ELSE RAISE EXCEPTION 'invalid_transition' USING ERRCODE='42501'; END IF;
   UPDATE public.provas_pedagogicas SET estado=r.estado,aprovado_por=r.aprovado_por,aprovado_em=r.aprovado_em,versao=versao+1,atualizado_em=clock_timestamp() WHERE id=r.id RETURNING * INTO r;
 END IF;
 -- Reuse the existing audit stream; do not put confidential questions or images in logs.
 INSERT INTO public.audit_logs(escola_id,user_id,actor_id,acao,tabela,registro_id,action,entity,entity_id,details)
 VALUES(r.escola_id,(SELECT p.user_id FROM public.profiles p WHERE p.user_id=v_actor LIMIT 1),v_actor,
  'PROVA_'||upper(p_acao),'provas_pedagogicas',r.id::text,
  'PROVA_'||upper(p_acao),'provas_pedagogicas',r.id::text,
  jsonb_build_object('versao',r.versao,'estado',r.estado,'autor_tipo',r.autor_tipo,'curso_matriz_id',r.curso_matriz_id,'trimestre',r.trimestre,'data_realizacao',r.data_realizacao,'hora_inicio',r.hora_inicio));
 RETURN r;
END;
$function$;


CREATE OR REPLACE FUNCTION public.klasse_save_academic_preferences_v1(p_escola_id uuid, p_frequencia_modelo text, p_frequencia_min_percent integer, p_modelo_avaliacao text, p_avaliacao_config jsonb, p_modelo_id uuid, p_permitir_inscricao_condicional boolean, p_permitir_progressao_com_recurso boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_status jsonb;
  v_formula jsonb;
  v_config public.configuracoes_escola%ROWTYPE;
  v_policy public.configuracoes_pedagogicas%ROWTYPE;
  v_pedagogical boolean;
BEGIN
  SELECT EXISTS(SELECT 1 FROM public.escola_users eu WHERE eu.escola_id=p_escola_id
    AND eu.user_id=v_actor AND eu.tenant_type='k12' AND eu.papel='diretor_pedagogico') INTO v_pedagogical;
  IF v_actor IS NULL OR p_escola_id IS NULL
    OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
    OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL)
    OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=v_actor AND (u.banned_until IS NULL OR u.banned_until<=now()))
    OR NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.user_id=v_actor
       AND s.id::text=auth.jwt()->>'session_id' AND (s.not_after IS NULL OR s.not_after>now()))
    OR NOT (CASE WHEN v_pedagogical THEN
      klasse_private.has_academic_capability(p_escola_id,'academic.settings.manage')
      ELSE coalesce(public.raa_has_exact_school_role(p_escola_id,ARRAY['admin','staff_admin','admin_escola','secretaria','admin_financeiro']::text[]),false)
      OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id=v_actor AND p.deleted_at IS NULL AND p.role::text IN ('super_admin','global_admin'))
      OR EXISTS (SELECT 1 FROM public.escola_administradores a WHERE a.escola_id=p_escola_id AND a.user_id=v_actor)
    END)
  THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_FORBIDDEN' USING ERRCODE='42501'; END IF;
  v_status := public.klasse_password_rotation_status();
  IF coalesce((v_status->>'required')::boolean,true) OR coalesce((v_status->>'session_stale')::boolean,true)
  THEN RAISE EXCEPTION 'PASSWORD_ROTATION_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_frequencia_modelo IS NULL OR p_frequencia_modelo NOT IN ('POR_AULA','POR_PERIODO')
    OR p_frequencia_min_percent IS NULL OR p_frequencia_min_percent NOT BETWEEN 0 AND 100
    OR p_modelo_avaliacao IS NULL OR p_modelo_avaliacao NOT IN ('SIMPLIFICADO','ANGOLANO_TRADICIONAL','COMPETENCIAS','DEPOIS')
    OR jsonb_typeof(p_avaliacao_config) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_avaliacao_config->'componentes') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_INVALID' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(p_avaliacao_config->'componentes')>100 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_avaliacao_config->'componentes') c
    WHERE jsonb_typeof(c) IS DISTINCT FROM 'object'
      OR jsonb_typeof(c->'code') IS DISTINCT FROM 'string' OR length(btrim(c->>'code')) NOT BETWEEN 1 AND 80
      OR jsonb_typeof(c->'peso') IS DISTINCT FROM 'number'
      OR jsonb_typeof(c->'ativo') IS DISTINCT FROM 'boolean'
      OR CASE WHEN jsonb_typeof(c->'peso')='number' THEN
           (c->>'peso')::numeric NOT BETWEEN 0 AND 100 OR trunc((c->>'peso')::numeric)<>(c->>'peso')::numeric
         ELSE true END
  ) OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_avaliacao_config->'componentes') c
    GROUP BY c->>'code' HAVING count(*)>1)
  THEN RAISE EXCEPTION 'ACADEMIC_COMPONENTS_INVALID' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('academic_preferences:'||p_escola_id::text,0));
  -- These preferences affect the whole school, including poles with no classes.
  -- Revalidate live capability and complete scope after the canonical writer lock.
  IF v_pedagogical AND (
    klasse_private.has_academic_capability(p_escola_id,'academic.settings.manage') IS DISTINCT FROM true
    OR (cc_security.is_enforced(p_escola_id) IS DISTINCT FROM false AND (
      NOT EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_escola_id AND p.ativo)
      OR EXISTS(SELECT 1 FROM public.escola_polos p WHERE p.escola_id=p_escola_id AND p.ativo
        AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos u
          WHERE u.escola_id=p_escola_id AND u.polo_id=p.id AND u.user_id=v_actor))
      OR EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y
        ON y.escola_id=t.escola_id AND y.id=t.session_id AND y.ativo AND y.arquivado_em IS NULL
        WHERE t.escola_id=p_escola_id AND NOT coalesce(cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo),false))
    ))
  ) THEN RAISE EXCEPTION 'ACADEMIC_PREFERENCES_FORBIDDEN' USING ERRCODE='42501'; END IF;
  IF p_modelo_id IS NOT NULL THEN
    SELECT jsonb_build_object('tipo','ponderada','mt_formula',jsonb_agg(c->>'code' ORDER BY ord),
      'pesos',jsonb_object_agg(c->>'code',(c->>'peso')::integer))
    INTO v_formula FROM jsonb_array_elements(p_avaliacao_config->'componentes') WITH ORDINALITY AS t(c,ord)
    WHERE (c->>'ativo')::boolean;
    IF v_formula->'mt_formula'='null'::jsonb THEN
      RAISE EXCEPTION 'ACADEMIC_COMPONENTS_REQUIRED' USING ERRCODE='22023';
    END IF;
    UPDATE public.modelos_avaliacao SET componentes=p_avaliacao_config,formula=v_formula,updated_at=now()
     WHERE id=p_modelo_id AND escola_id=p_escola_id AND tipo='trimestral' AND curso_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'ACADEMIC_MODEL_NOT_FOUND' USING ERRCODE='22023'; END IF;
  END IF;
  INSERT INTO public.configuracoes_escola(escola_id,estrutura,tipo_presenca,periodo_tipo,autogerar_periodos,
    frequencia_modelo,frequencia_min_percent,modelo_avaliacao,avaliacao_config,updated_at,updated_by)
  VALUES(p_escola_id,'classes',CASE WHEN p_frequencia_modelo='POR_AULA' THEN 'secao' ELSE 'curso' END,
    'trimestre',false,p_frequencia_modelo,p_frequencia_min_percent,p_modelo_avaliacao,p_avaliacao_config,now(),v_actor)
  ON CONFLICT(escola_id) DO UPDATE SET
    frequencia_modelo=EXCLUDED.frequencia_modelo,frequencia_min_percent=EXCLUDED.frequencia_min_percent,
    modelo_avaliacao=EXCLUDED.modelo_avaliacao,avaliacao_config=EXCLUDED.avaliacao_config,
    updated_at=EXCLUDED.updated_at,updated_by=EXCLUDED.updated_by RETURNING * INTO v_config;
  INSERT INTO public.configuracoes_pedagogicas(escola_id,permitir_inscricao_condicional,
    permitir_progressao_com_recurso,updated_at,updated_by)
  VALUES(p_escola_id,coalesce(p_permitir_inscricao_condicional,false),coalesce(p_permitir_progressao_com_recurso,true),now(),v_actor)
  ON CONFLICT(escola_id) DO UPDATE SET
    permitir_inscricao_condicional=coalesce(p_permitir_inscricao_condicional,configuracoes_pedagogicas.permitir_inscricao_condicional),
    permitir_progressao_com_recurso=coalesce(p_permitir_progressao_com_recurso,configuracoes_pedagogicas.permitir_progressao_com_recurso),
    updated_at=now(),updated_by=v_actor RETURNING * INTO v_policy;
  RETURN jsonb_build_object('ok',true,'frequencia_modelo',v_config.frequencia_modelo,
    'frequencia_min_percent',v_config.frequencia_min_percent,'modelo_avaliacao',v_config.modelo_avaliacao,
    'avaliacao_config',v_config.avaliacao_config,'has_config',true,'policy_configured',true,
    'permitir_inscricao_condicional',v_policy.permitir_inscricao_condicional,
    'permitir_progressao_com_recurso',v_policy.permitir_progressao_com_recurso);
END;
$function$;


-- One distribution implementation. Legacy calls retain invoker RLS.
CREATE FUNCTION klasse_private.provas_destinatarios_core(p_escola uuid, p_prova uuid, p_versao integer, p_modo text, p_turmas uuid[], p_matricula uuid, p_offset integer, p_limit integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE r public.provas_pedagogicas; v_items jsonb; v_total integer; v_allowed integer; v_duplicate boolean; v_snapshot text;
BEGIN
 IF NOT klasse_private.has_academic_capability(p_escola,'exams.distribute') AND NOT provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','secretaria','secretaria_financeiro','admin_financeiro']) THEN
  RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
 END IF;
 IF p_modo IS NULL OR p_modo NOT IN ('turmas','alunos','imprimir') OR p_limit IS NULL OR p_limit NOT IN (1,5,10,20,40) OR p_offset IS NULL OR p_offset<0 OR p_offset>10000 OR p_turmas IS NULL OR cardinality(p_turmas)>10 OR array_position(p_turmas,NULL::uuid) IS NOT NULL OR cardinality(p_turmas)<>(SELECT count(DISTINCT x) FROM unnest(p_turmas) x) THEN
  RAISE EXCEPTION 'invalid_distribution' USING ERRCODE='22023';
 END IF;
 IF (p_modo='turmas' AND (cardinality(p_turmas)<>0 OR p_matricula IS NOT NULL OR p_offset<>0))
 OR (p_modo='alunos' AND (cardinality(p_turmas)<>1 OR p_matricula IS NOT NULL OR p_offset<>0))
 OR (p_modo='imprimir' AND (cardinality(p_turmas)=0 OR (p_matricula IS NOT NULL AND (cardinality(p_turmas)<>1 OR p_offset<>0)))) THEN
  RAISE EXCEPTION 'invalid_distribution' USING ERRCODE='22023';
 END IF;
 SELECT * INTO r FROM public.provas_pedagogicas WHERE id=p_prova AND escola_id=p_escola AND estado='aprovada';
 IF NOT FOUND THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 IF p_versao IS DISTINCT FROM r.versao THEN RAISE EXCEPTION 'version_conflict' USING ERRCODE='40001'; END IF;
 IF klasse_private.has_academic_capability(p_escola,'exams.distribute') AND (
   NOT klasse_private.pedagogical_exam_context(p_escola,r.ano_letivo_id,r.curso_matriz_id,r.trimestre,false)
   OR (p_modo='imprimir' AND NOT klasse_private.has_academic_capability(p_escola,'exams.print'))
 ) THEN RAISE EXCEPTION 'pedagogical_exam_scope_forbidden' USING ERRCODE='42501'; END IF;
 WITH eligible AS MATERIALIZED (
   SELECT t.id,t.nome,t.letra,t.turno,t.sala,c.nome AS curso
   FROM public.turmas t
   JOIN public.curso_matriz cm ON cm.id=r.curso_matriz_id AND cm.escola_id=t.escola_id AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=r.ano_letivo_id
   LEFT JOIN public.cursos c ON c.id=t.curso_id AND c.escola_id=t.escola_id
   WHERE t.escola_id=p_escola AND t.ano_letivo_id=r.ano_letivo_id AND t.session_id=r.ano_letivo_id
     AND (NOT klasse_private.has_academic_capability(p_escola,'exams.distribute')
       OR cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo))
     AND (p_modo='turmas' OR t.id=ANY(p_turmas))
     AND EXISTS(SELECT 1 FROM public.turma_disciplinas td WHERE td.escola_id=p_escola AND td.turma_id=t.id AND td.curso_matriz_id=r.curso_matriz_id
      AND (td.periodos_ativos IS NULL OR r.trimestre=ANY(td.periodos_ativos)))
 ), roster AS MATERIALIZED (
   SELECT m.id AS matricula_id,m.aluno_id,e.id AS turma_id,e.nome AS turma,e.letra,e.turno,e.sala,e.curso,
     coalesce(nullif(btrim(a.nome_completo),''),a.nome) AS nome,a.numero_processo,m.numero_chamada
   FROM eligible e
   JOIN public.matriculas m ON m.escola_id=p_escola AND m.session_id=r.ano_letivo_id AND m.turma_id=e.id
   JOIN public.alunos a ON a.id=m.aluno_id AND a.escola_id=m.escola_id AND a.deleted_at IS NULL
   WHERE m.ativo IS TRUE AND lower(btrim(m.status)) IN ('ativo','ativa','active')
     AND (p_matricula IS NULL OR m.id=p_matricula)
 ), stats AS (
   SELECT count(*)::integer AS total,count(DISTINCT aluno_id)<>count(*) AS duplicate,md5(coalesce(string_agg(matricula_id::text,',' ORDER BY turma,numero_chamada NULLS LAST,nome,matricula_id),'')) AS snapshot FROM roster
 ), payload AS (
   SELECT CASE WHEN p_modo='turmas' THEN (
    SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.nome,q.id),'[]'::jsonb) FROM (
      SELECT e.id,e.nome,e.letra,e.turno,e.sala,e.curso,count(roster.matricula_id)::integer AS total
      FROM eligible e LEFT JOIN roster ON roster.turma_id=e.id GROUP BY e.id,e.nome,e.letra,e.turno,e.sala,e.curso
      ORDER BY e.nome,e.id LIMIT 501
    ) q
   ) ELSE (
    SELECT coalesce(jsonb_agg(to_jsonb(q)-'aluno_id' ORDER BY q.turma,q.numero_chamada NULLS LAST,q.nome,q.matricula_id),'[]'::jsonb) FROM (
      SELECT * FROM roster ORDER BY turma,numero_chamada NULLS LAST,nome,matricula_id
      LIMIT CASE WHEN p_modo='alunos' THEN 1001 ELSE p_limit END OFFSET p_offset
    ) q
   ) END AS items
 )
 SELECT payload.items,stats.total,(SELECT count(*) FROM eligible)::integer,stats.duplicate,stats.snapshot INTO v_items,v_total,v_allowed,v_duplicate,v_snapshot FROM payload CROSS JOIN stats;
 IF p_modo<>'turmas' AND v_allowed<>cardinality(p_turmas) THEN RAISE EXCEPTION 'invalid_turma' USING ERRCODE='42501'; END IF;
 IF p_modo<>'turmas' AND v_duplicate THEN RAISE EXCEPTION 'duplicate_active_enrollment' USING ERRCODE='22023'; END IF;
 IF (p_modo='turmas' AND v_allowed>500) OR (p_modo='alunos' AND v_total>1000) THEN RAISE EXCEPTION 'distribution_limit' USING ERRCODE='22023'; END IF;
 IF p_modo='imprimir' AND (v_total=0 OR p_offset>=v_total OR (p_matricula IS NOT NULL AND v_total<>1)) THEN RAISE EXCEPTION 'no_eligible_students' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('items',v_items,'total',v_total,'offset',p_offset,'limit',p_limit,'snapshot',v_snapshot);
END;
$function$;

REVOKE ALL ON FUNCTION klasse_private.provas_destinatarios_core(uuid,uuid,integer,text,uuid[],uuid,integer,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.provas_destinatarios_core(uuid,uuid,integer,text,uuid[],uuid,integer,integer) TO authenticated;
-- Narrow projection for pedagogical distribution; never exposes raw student tables.
CREATE FUNCTION klasse_private.pedagogical_exam_recipients(p_escola uuid,p_prova uuid,p_versao integer,p_modo text,p_turmas uuid[],p_matricula uuid,p_offset integer,p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
BEGIN
 IF NOT klasse_private.has_academic_capability(p_escola,'exams.distribute') THEN
  RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
 RETURN klasse_private.provas_destinatarios_core(p_escola,p_prova,p_versao,p_modo,p_turmas,p_matricula,p_offset,p_limit);
END $reader$;
REVOKE ALL ON FUNCTION klasse_private.pedagogical_exam_recipients(uuid,uuid,integer,text,uuid[],uuid,integer,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_exam_recipients(uuid,uuid,integer,text,uuid[],uuid,integer,integer) TO authenticated;
CREATE OR REPLACE FUNCTION public.provas_destinatarios(p_escola uuid,p_prova uuid,p_versao integer,p_modo text,p_turmas uuid[],p_matricula uuid,p_offset integer,p_limit integer DEFAULT 40)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $wrapper$
BEGIN
 IF klasse_private.has_academic_capability(p_escola,'exams.distribute') THEN
  RETURN klasse_private.pedagogical_exam_recipients(p_escola,p_prova,p_versao,p_modo,p_turmas,p_matricula,p_offset,p_limit);
 END IF;
 RETURN klasse_private.provas_destinatarios_core(p_escola,p_prova,p_versao,p_modo,p_turmas,p_matricula,p_offset,p_limit);
END $wrapper$;
NOTIFY pgrst,'reload schema';
COMMIT;
