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
