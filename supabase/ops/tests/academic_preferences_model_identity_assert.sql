\set ON_ERROR_STOP on
CREATE TABLE public.escolas(id uuid PRIMARY KEY);
CREATE TABLE public.cursos(id uuid PRIMARY KEY,escola_id uuid);
CREATE TABLE public.profiles(user_id uuid,role text,deleted_at timestamptz);
CREATE TABLE auth.users(id uuid,banned_until timestamptz);
CREATE TABLE auth.sessions(id uuid,user_id uuid,not_after timestamptz);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claims',true)::jsonb$$;
CREATE FUNCTION public.raa_has_exact_school_role(uuid,text[]) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM public.escola_users WHERE escola_id=$1 AND user_id=auth.uid() AND papel=ANY($2))$$;
CREATE FUNCTION public.klasse_password_rotation_status() RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT '{"required":false,"session_stale":false}'::jsonb$$;
CREATE TABLE public.escola_administradores(escola_id uuid,user_id uuid);
CREATE TABLE public.escola_polos(id uuid,escola_id uuid,ativo boolean);
CREATE TABLE public.escola_user_polos(escola_id uuid,polo_id uuid,user_id uuid);
CREATE FUNCTION cc_security.is_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE TABLE public.configuracoes_escola(escola_id uuid PRIMARY KEY,estrutura text,tipo_presenca text,periodo_tipo text,autogerar_periodos boolean,frequencia_modelo text,frequencia_min_percent integer,modelo_avaliacao text,avaliacao_config jsonb,updated_at timestamptz,updated_by uuid);
CREATE TABLE public.configuracoes_pedagogicas(escola_id uuid PRIMARY KEY,permitir_inscricao_condicional boolean,permitir_progressao_com_recurso boolean,updated_at timestamptz,updated_by uuid);
CREATE TABLE public.modelos_avaliacao(id uuid PRIMARY KEY,escola_id uuid,tipo text,curso_id uuid,nome text,componentes jsonb,formula jsonb,regras jsonb,is_default boolean DEFAULT false,updated_at timestamptz,updated_by uuid);
CREATE UNIQUE INDEX fixture_default ON public.modelos_avaliacao(escola_id,tipo) WHERE curso_id IS NULL AND is_default;
ALTER TABLE public.curso_matriz ADD COLUMN avaliacao_mode text,ADD COLUMN avaliacao_modelo_id uuid,ADD COLUMN avaliacao_disciplina_id uuid;
INSERT INTO public.escolas VALUES(fid(1)),(fid(100));
INSERT INTO public.cursos VALUES(fid(11),fid(1));
INSERT INTO public.escola_users VALUES(fid(1),fid(17),'admin','k12');
INSERT INTO public.profiles VALUES(fid(17),'admin',NULL);
INSERT INTO auth.users VALUES(fid(17),NULL);
INSERT INTO auth.sessions VALUES(fid(18),fid(17),NULL);
INSERT INTO public.modelos_avaliacao(id,escola_id,tipo,nome,componentes,formula,regras,is_default) VALUES
 (fid(40),fid(1),'trimestral','Anterior','{"componentes":[{"code":"MAC","peso":100,"ativo":true}]}','{"old":true}','{}',true),
 (fid(41),fid(1),'trimestral','Novo','{"componentes":[{"code":"MAC","peso":50,"ativo":true},{"code":"NPT","peso":50,"ativo":true}]}','{"original":true}','{}',false),
 (fid(42),fid(100),'trimestral','Outro','{"componentes":[{"code":"MAC","peso":100,"ativo":true}]}','{}','{}',true);
\ir academic_klasse_save_academic_preferences_v1_predecessor.sql
\ir academic_raa_offering_model_contract_v1_predecessor.sql
\ir ../candidates/academic_preferences_model_identity_v1.sql
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',fid(17),'escola_id',fid(1),'session_id',fid(18))::text,true),set_config('fixture.live','yes',true);
DO $test$
DECLARE j jsonb; cfg jsonb:='{"componentes":[{"code":"MAC","peso":50,"ativo":true},{"code":"NPT","peso":50,"ativo":true}]}'; original_snapshot jsonb;
BEGIN
 SELECT avaliacao_modelo_snapshot INTO original_snapshot FROM public.turma_disciplinas WHERE id=fid(6);
 j:=public.klasse_save_academic_preferences_v1(fid(1),'POR_AULA',75,'SIMPLIFICADO',cfg,fid(41),NULL,NULL);
 IF j->>'modelo_avaliacao_id' IS DISTINCT FROM fid(41)::text OR (SELECT count(*) FROM public.modelos_avaliacao WHERE escola_id=fid(1) AND is_default)<>1 OR NOT (SELECT is_default FROM public.modelos_avaliacao WHERE id=fid(41)) THEN RAISE EXCEPTION 'default identity not committed'; END IF;
 IF (internal.raa_offering_model_contract_v1(fid(1),fid(4))->>'modelo_id') IS DISTINCT FROM fid(41)::text THEN RAISE EXCEPTION 'publication resolver disagrees'; END IF;
 IF (SELECT formula FROM public.modelos_avaliacao WHERE id=fid(41)) IS DISTINCT FROM '{"original":true}'::jsonb THEN RAISE EXCEPTION 'selection changed formula'; END IF;
 IF (SELECT avaliacao_modelo_snapshot FROM public.turma_disciplinas WHERE id=fid(6)) IS DISTINCT FROM original_snapshot THEN RAISE EXCEPTION 'historical snapshot changed'; END IF;
 BEGIN PERFORM public.klasse_save_academic_preferences_v1(fid(1),'POR_AULA',75,'SIMPLIFICADO',cfg,fid(42),NULL,NULL); RAISE EXCEPTION 'foreign model accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM public.klasse_save_academic_preferences_v1(fid(1),'POR_AULA',75,'SIMPLIFICADO','{"componentes":[{"code":"MAC","peso":50,"ativo":true}]}',fid(40),NULL,NULL); RAISE EXCEPTION 'invalid total accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF NOT (SELECT is_default FROM public.modelos_avaliacao WHERE id=fid(41)) OR NOT (SELECT is_default FROM public.modelos_avaliacao WHERE id=fid(42)) THEN RAISE EXCEPTION 'failed operation modified defaults'; END IF;
END $test$;
ROLLBACK;
SELECT 'ACADEMIC_MODEL_IDENTITY_PASSED';

-- Publication candidate uses the same predecessor and fixture. No migration replay.
\ir ../candidates/academic_model_publication_v1.sql
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',fid(17),'escola_id',fid(1),'session_id',fid(18))::text,true),set_config('fixture.live','yes',true);
DO $publication_test$
DECLARE first_config jsonb:='{"componentes":[{"code":"MAC","peso":60,"ativo":true},{"code":"NPT","peso":40,"ativo":true}]}';
 second_config jsonb:='{"componentes":[{"code":"MAC","peso":55,"ativo":true},{"code":"NPT","peso":45,"ativo":true}]}';
 third_config jsonb:='{"componentes":[{"code":"MAC","peso":50,"ativo":true},{"code":"NPT","peso":50,"ativo":true}]}';
 preview jsonb; next_preview jsonb; result jsonb; frozen jsonb; published_snapshot jsonb;
BEGIN
 IF has_function_privilege('anon','public.academic_model_publish_v1(uuid,uuid,text)','EXECUTE')
 OR has_function_privilege('service_role','public.academic_model_publish_v1(uuid,uuid,text)','EXECUTE')
 OR NOT has_function_privilege('authenticated','public.academic_model_publish_v1(uuid,uuid,text)','EXECUTE')
 OR has_table_privilege('authenticated','internal.academic_model_publications','INSERT')
 OR has_table_privilege('authenticated','internal.academic_model_publications','UPDATE')
 OR has_table_privilege('authenticated','internal.academic_model_publications','DELETE')
 THEN RAISE EXCEPTION 'publication ACL is not narrow'; END IF;
 SELECT avaliacao_modelo_snapshot INTO frozen FROM public.turma_disciplinas WHERE id=fid(6);
 PERFORM public.klasse_save_academic_preferences_v1(fid(1),'POR_AULA',75,'SIMPLIFICADO',first_config,fid(41),NULL,NULL);
 preview:=public.academic_model_publication_preview_v1(fid(1),fid(41));
 IF preview->>'previous_version' IS DISTINCT FROM '0' OR length(preview->>'digest')<>64
 THEN RAISE EXCEPTION 'first preview invalid'; END IF;
 IF EXISTS(SELECT 1 FROM internal.academic_model_publications) THEN RAISE EXCEPTION 'preview wrote data'; END IF;
 result:=public.academic_model_publish_v1(fid(1),fid(41),preview->>'digest');
 IF result->>'version' IS DISTINCT FROM '1' OR result->>'unchanged' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'publication did not commit'; END IF;
 published_snapshot:=internal.raa_offering_model_contract_v1(fid(1),fid(4));
 IF published_snapshot IS DISTINCT FROM preview->'snapshot' THEN RAISE EXCEPTION 'resolver not reading publication'; END IF;
 result:=public.academic_model_publish_v1(fid(1),fid(41),preview->>'digest');
 IF result->>'unchanged' IS DISTINCT FROM 'true' OR (SELECT count(*) FROM internal.academic_model_publications)<>1
 THEN RAISE EXCEPTION 'publication replay created another version'; END IF;
 PERFORM public.klasse_save_academic_preferences_v1(fid(1),'POR_AULA',75,'SIMPLIFICADO',second_config,fid(41),NULL,NULL);
 IF internal.raa_offering_model_contract_v1(fid(1),fid(4)) IS DISTINCT FROM published_snapshot
 THEN RAISE EXCEPTION 'draft edit changed effective publication'; END IF;
 next_preview:=public.academic_model_publication_preview_v1(fid(1),fid(41));
 PERFORM public.klasse_save_academic_preferences_v1(fid(1),'POR_AULA',75,'SIMPLIFICADO',third_config,fid(41),NULL,NULL);
 BEGIN
  PERFORM public.academic_model_publish_v1(fid(1),fid(41),next_preview->>'digest');
  RAISE EXCEPTION 'stale publication accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF (SELECT count(*) FROM internal.academic_model_publications)<>1 THEN RAISE EXCEPTION 'stale publication wrote'; END IF;
 next_preview:=public.academic_model_publication_preview_v1(fid(1),fid(41));
 result:=public.academic_model_publish_v1(fid(1),fid(41),next_preview->>'digest');
 IF result->>'version' IS DISTINCT FROM '2' OR internal.raa_offering_model_contract_v1(fid(1),fid(4)) IS DISTINCT FROM next_preview->'snapshot'
 THEN RAISE EXCEPTION 'second publication not effective'; END IF;
 IF (SELECT snapshot FROM internal.academic_model_publications WHERE school_id=fid(1) AND publication_version=1) IS DISTINCT FROM published_snapshot
 OR (SELECT avaliacao_modelo_snapshot FROM public.turma_disciplinas WHERE id=fid(6)) IS DISTINCT FROM frozen
 OR (SELECT count(*) FROM internal.academic_model_publications WHERE published_by=fid(17))<>2
 THEN RAISE EXCEPTION 'historical snapshot or actor changed'; END IF;
 BEGIN
  PERFORM public.academic_model_publication_preview_v1(fid(100),fid(42));
  RAISE EXCEPTION 'foreign school preview accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.academic_model_publication_preview_v1(fid(1),fid(42));
  RAISE EXCEPTION 'foreign model accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM set_config('fixture.live','no',true);
 BEGIN
  PERFORM public.academic_model_publish_v1(fid(1),fid(41),next_preview->>'digest');
  RAISE EXCEPTION 'revoked session published';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $publication_test$;
ROLLBACK;
SELECT 'ACADEMIC_MODEL_PUBLICATION_PASSED';
