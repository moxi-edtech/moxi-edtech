-- Forward-only candidate. Do not apply to production until cross-domain homologation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF to_regclass('klasse_presence_private.institutional_staff_rollout') IS NULL THEN
  RAISE EXCEPTION 'PEDAGOGICAL_REQUIRES_STAFF_ROLLOUT';
 END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.institutional_membership_authority(uuid)')) IS DISTINCT FROM 'ecd6f5449424148c8ee3f0ee416cdd3e' THEN RAISE EXCEPTION 'PEDAGOGICAL_BASELINE_CHANGED: klasse_private.institutional_membership_authority'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('provas_private.provas_opcoes(uuid,uuid,uuid)')) IS DISTINCT FROM '4051b2719270d13de6e0cf2e11a4eb3b' THEN RAISE EXCEPTION 'PEDAGOGICAL_BASELINE_CHANGED: provas_private.provas_opcoes'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('provas_private.provas_contexto(uuid,uuid)')) IS DISTINCT FROM '73caff93ebc495bb4c364b77341d3da9' THEN RAISE EXCEPTION 'PEDAGOGICAL_BASELINE_CHANGED: provas_private.provas_contexto'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('provas_private.provas_mutar(uuid,uuid,integer,text,jsonb)')) IS DISTINCT FROM '5c62edbc39f3acfece6d7e74d6e15db4' THEN RAISE EXCEPTION 'PEDAGOGICAL_BASELINE_CHANGED: provas_private.provas_mutar'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.provas_faceta(uuid,text,jsonb,boolean)')) IS DISTINCT FROM '84d8d0a8f1d621e833b80734f449076f' THEN RAISE EXCEPTION 'PEDAGOGICAL_BASELINE_CHANGED: public.provas_faceta'; END IF;
 IF (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('public.provas_por_professor(uuid,uuid)')) IS DISTINCT FROM '7596d3406eb72d2653adc11681427a93' THEN RAISE EXCEPTION 'PEDAGOGICAL_BASELINE_CHANGED: public.provas_por_professor'; END IF;
END $preflight$;

-- Independent, per-domain opt-in on the existing rollout table.
ALTER TABLE klasse_presence_private.institutional_staff_rollout
 ADD COLUMN pedagogical_exams_enabled boolean NOT NULL DEFAULT false;

-- Only the existing live authority resolver can advertise the capability.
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
 ELSE RETURN NULL;
 END CASE;
 RETURN jsonb_build_object('user_id',v_uid,'school_id',p_school,'membership_role',v_role,
   'portal',v_portal,'capabilities',to_jsonb(v_caps),'approved_route_templates','[]'::jsonb);
END $$;

CREATE FUNCTION provas_private.pedagogical_review_allowed(p_school uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $review$
 SELECT coalesce((a->>'membership_role'='diretor_pedagogico') AND
  (a->'capabilities' ? 'exams.review') AND (a->'capabilities' ? 'exams.approve'),false)
 FROM (SELECT public.klasse_institutional_membership_authority(p_school) a) q
$review$;
REVOKE ALL ON FUNCTION provas_private.pedagogical_review_allowed(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION provas_private.pedagogical_review_allowed(uuid) TO authenticated;
-- Additive SELECT policy; the existing restrictive live-session guard remains.
CREATE POLICY provas_pedagogical_review_read ON public.provas_pedagogicas FOR SELECT TO authenticated
 USING (provas_private.pedagogical_review_allowed(escola_id));
CREATE OR REPLACE FUNCTION provas_private.provas_opcoes(p_escola uuid,p_ano uuid,p_matriz uuid DEFAULT NULL)
RETURNS TABLE(ano_letivo_id uuid,curso_matriz_id uuid,ano_lectivo text,classe text,disciplina text,curso text,trimestre integer)
LANGUAGE sql STABLE SET search_path='' AS $academic$
 SELECT DISTINCT a.id,cm.id,
   extract(year from a.data_inicio)::integer::text||'/'||extract(year from a.data_fim)::integer::text,
   cl.nome,dc.nome,c.nome,pl.numero::integer
 FROM public.anos_letivos a
 JOIN public.curso_curriculos cc ON cc.ano_letivo_id=a.id AND cc.escola_id=a.escola_id AND cc.status='published'
 JOIN public.curso_matriz cm ON cm.curso_curriculo_id=cc.id AND cm.escola_id=a.escola_id AND cm.curso_id=cc.curso_id AND cm.ativo=true
 JOIN public.classes cl ON cl.id=cm.classe_id AND cl.escola_id=a.escola_id
 JOIN public.cursos c ON c.id=cm.curso_id AND c.escola_id=a.escola_id
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=a.escola_id
 JOIN public.periodos_letivos pl ON pl.ano_letivo_id=a.id AND pl.escola_id=a.escola_id AND pl.tipo='TRIMESTRE' AND pl.numero BETWEEN 1 AND 3
 WHERE a.escola_id=p_escola AND a.id=p_ano AND (p_matriz IS NULL OR cm.id=p_matriz)
 AND (cl.ano_letivo_id IS NULL OR cl.ano_letivo_id=a.id)
 AND (cc.classe_id IS NULL OR cc.classe_id=cl.id)
 AND (cm.periodos_ativos IS NULL OR pl.numero=ANY(cm.periodos_ativos))
 AND (
  (provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']) OR provas_private.pedagogical_review_allowed(p_escola))
  OR (
   provas_private.provas_papel(p_escola,ARRAY['professor']) AND EXISTS (
    SELECT 1 FROM public.turma_disciplinas td
    JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
    JOIN public.professores pr ON pr.escola_id=t.escola_id AND pr.profile_id=auth.uid()
    WHERE td.escola_id=p_escola AND td.curso_matriz_id=cm.id AND t.ano_letivo_id=a.id AND t.session_id=a.id
      AND t.classe_id=cm.classe_id AND t.curso_id=cm.curso_id
      AND (td.periodos_ativos IS NULL OR pl.numero=ANY(td.periodos_ativos))
      AND (td.professor_id=pr.id OR EXISTS (
       SELECT 1 FROM public.turma_disciplinas_professores tdp
       WHERE tdp.escola_id=p_escola AND tdp.turma_id=t.id AND tdp.disciplina_id=cm.disciplina_id AND tdp.professor_id=pr.id
      ))
   )
  )
 );
$academic$;
CREATE OR REPLACE FUNCTION provas_private.provas_contexto(p_escola uuid,p_ano uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $context$
DECLARE v_result jsonb;
BEGIN
 IF NOT provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro','professor']) AND NOT provas_private.pedagogical_review_allowed(p_escola) THEN
  RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501';
 END IF;
 IF p_ano IS NULL THEN
  SELECT coalesce(jsonb_agg(to_jsonb(y) ORDER BY y.ativo DESC,y.data_inicio DESC,y.id),'[]'::jsonb) INTO v_result
  FROM (SELECT a.id,a.ativo,a.data_inicio,
   extract(year from a.data_inicio)::integer::text||'/'||extract(year from a.data_fim)::integer::text AS label
   FROM public.anos_letivos a WHERE a.escola_id=p_escola ORDER BY a.ativo DESC,a.data_inicio DESC,a.id LIMIT 101) y;
  IF jsonb_array_length(v_result)>100 THEN RAISE EXCEPTION 'too_many_academic_years' USING ERRCODE='22023'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.anos_letivos WHERE id=p_ano AND escola_id=p_escola) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(o)||jsonb_build_object('cotacao_max_cent',provas_private.provas_cotacao_max(p_escola,o.ano_letivo_id,o.curso_matriz_id,o.trimestre)) ORDER BY o.curso,o.classe,o.disciplina,o.curso_matriz_id,o.trimestre),'[]'::jsonb) INTO v_result
  FROM (SELECT * FROM provas_private.provas_opcoes(p_escola,p_ano,NULL) ORDER BY curso,classe,disciplina,curso_matriz_id,trimestre LIMIT 1501) o;
  IF jsonb_array_length(v_result)>1500 THEN RAISE EXCEPTION 'too_many_academic_options' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN v_result;
END;
$context$;
CREATE OR REPLACE FUNCTION provas_private.provas_mutar(p_escola uuid,p_id uuid,p_versao integer,p_acao text,p_dados jsonb)
RETURNS public.provas_pedagogicas LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE r public.provas_pedagogicas; v_actor uuid:=auth.uid();
 v_admin boolean; v_prof boolean; v_review boolean; v_body jsonb; v_context record; v_date date; v_time time without time zone;
BEGIN
 v_admin:=provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']);
 v_prof:=provas_private.provas_papel(p_escola,ARRAY['professor']);
 v_review:=provas_private.pedagogical_review_allowed(p_escola);
 IF v_review AND NOT v_admin AND (p_acao IS NULL OR p_acao NOT IN ('aprovar','devolver')) THEN
  RAISE EXCEPTION 'pedagogical_review_only' USING ERRCODE='42501';
 END IF;
 v_admin:=v_admin OR v_review;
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
   IF v_review AND r.estado<>'em_revisao' THEN RAISE EXCEPTION 'pedagogical_review_requires_submission' USING ERRCODE='42501'; END IF;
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
$$;
CREATE OR REPLACE FUNCTION public.provas_faceta(p_escola uuid,p_categoria text,p_filtros jsonb,p_historico boolean)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 WITH f AS (SELECT coalesce(p_filtros,'{}'::jsonb)-p_categoria AS v,
   (timezone('Africa/Luanda',now()))::date AS hoje),
 permitted AS MATERIALIZED (
   SELECT p.id,p.autor_id,p.ano_letivo_id,p.curso_matriz_id,p.tipo_prova,p.estado,
     p.classe,p.disciplina,p.ano_lectivo,p.trimestre,p.data_realizacao
   FROM public.provas_pedagogicas p CROSS JOIN f
   WHERE p.escola_id=p_escola
     AND (provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']) OR provas_private.pedagogical_review_allowed(p_escola))
     AND CASE WHEN p_historico THEN p.estado='arquivada' ELSE p.estado<>'arquivada' END
     AND (f.v->>'tipo' IS NULL OR p.tipo_prova::text=f.v->>'tipo')
     AND (f.v->>'estado' IS NULL OR p.estado::text=f.v->>'estado')
     AND (f.v->>'trimestre' IS NULL OR p.trimestre::text=f.v->>'trimestre')
     AND (f.v->>'ano' IS NULL OR p.ano_lectivo=f.v->>'ano')
     AND (f.v->>'classe' IS NULL OR p.classe=f.v->>'classe')
     AND (f.v->>'disciplina' IS NULL OR p.disciplina=f.v->>'disciplina')
     AND (f.v->>'autoria' IS NULL OR (f.v->>'autoria'='sistema' AND p.autor_id IS NULL) OR (f.v->>'autoria'='utilizador' AND p.autor_id IS NOT NULL))
     AND (f.v->>'periodo' IS NULL OR (f.v->>'periodo'='sem_data' AND p.data_realizacao IS NULL) OR (f.v->>'periodo'='futuras' AND p.data_realizacao>=f.hoje) OR (f.v->>'periodo'='passadas' AND p.data_realizacao<f.hoje))
     AND (f.v->>'professor' IS NULL OR p.id IN (SELECT x.id FROM public.provas_por_professor(p_escola,(f.v->>'professor')::uuid) x))
 ), academic AS MATERIALIZED (
   SELECT DISTINCT td.professor_id,td.turma_id,cm.disciplina_id
   FROM permitted p
   JOIN public.turma_disciplinas td ON td.escola_id=p_escola AND td.curso_matriz_id=p.curso_matriz_id
   JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=p_escola AND t.ano_letivo_id=p.ano_letivo_id AND t.session_id=p.ano_letivo_id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id
   WHERE p_categoria='professor' AND (td.periodos_ativos IS NULL OR p.trimestre=ANY(td.periodos_ativos))
 ), docentes AS (
   SELECT pr.id AS id FROM permitted p JOIN public.professores pr ON pr.escola_id=p_escola AND pr.profile_id=p.autor_id WHERE p_categoria='professor'
   UNION
   SELECT a.professor_id FROM academic a
   UNION
   SELECT tdp.professor_id FROM academic a JOIN public.turma_disciplinas_professores tdp ON tdp.escola_id=p_escola AND tdp.turma_id=a.turma_id AND tdp.disciplina_id=a.disciplina_id
 ), valores AS (
   SELECT CASE p_categoria WHEN 'classe' THEN p.classe WHEN 'disciplina' THEN p.disciplina WHEN 'ano' THEN p.ano_lectivo
     WHEN 'tipo' THEN p.tipo_prova::text WHEN 'estado' THEN p.estado::text WHEN 'trimestre' THEN p.trimestre::text
     WHEN 'autoria' THEN CASE WHEN p.autor_id IS NULL THEN 'sistema' ELSE 'utilizador' END
     WHEN 'periodo' THEN CASE WHEN p.data_realizacao IS NULL THEN 'sem_data' WHEN p.data_realizacao>=f.hoje THEN 'futuras' ELSE 'passadas' END END AS valor
   FROM permitted p CROSS JOIN f WHERE p_categoria<>'professor'
   UNION
   SELECT pr.id::text FROM docentes d JOIN public.professores pr ON pr.escola_id=p_escola AND pr.id=d.id
 )
 SELECT ARRAY(SELECT DISTINCT valor FROM valores WHERE valor IS NOT NULL AND valor<>'' ORDER BY valor LIMIT 2001);
$$;
CREATE OR REPLACE FUNCTION public.provas_por_professor(p_escola uuid,p_professor uuid)
RETURNS SETOF public.provas_pedagogicas LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT p.* FROM public.provas_pedagogicas p
 JOIN public.professores pr ON pr.id=p_professor AND pr.escola_id=p_escola
 WHERE p.escola_id=p_escola
 AND (provas_private.provas_papel(p_escola,ARRAY['admin','admin_escola','diretor','admin_secretaria','admin_secretario','staff_admin','admin_financeiro']) OR provas_private.pedagogical_review_allowed(p_escola))
 AND (p.autor_id=pr.profile_id OR EXISTS (
  SELECT 1 FROM public.turma_disciplinas td
  JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=p_escola AND t.ano_letivo_id=p.ano_letivo_id AND t.session_id=p.ano_letivo_id
  JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=p_escola AND cm.classe_id=t.classe_id AND cm.curso_id=t.curso_id
  WHERE td.escola_id=p_escola AND td.curso_matriz_id=p.curso_matriz_id
    AND (td.periodos_ativos IS NULL OR p.trimestre=ANY(td.periodos_ativos))
    AND (td.professor_id=pr.id OR EXISTS (SELECT 1 FROM public.turma_disciplinas_professores tdp WHERE tdp.escola_id=p_escola AND tdp.turma_id=t.id AND tdp.disciplina_id=cm.disciplina_id AND tdp.professor_id=pr.id))
 ));
$$;
NOTIFY pgrst,'reload schema';
COMMIT;
