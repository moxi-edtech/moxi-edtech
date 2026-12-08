\set ON_ERROR_STOP on
-- Disposable fixture. Uses the actual draft helper and v2 publication wrapper;
-- class validator/materializer remain fixture doubles, not evidence of real RAA.
\ir curriculum_template_first_atomic_fixture.sql
\if :{?reuse_roles}
\else
CREATE ROLE service_role NOLOGIN;
\endif
CREATE FUNCTION public.immutable_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT $1 $$;
ALTER TABLE public.disciplinas_catalogo ADD COLUMN nome_norm text GENERATED ALWAYS AS (lower(regexp_replace(btrim(nome),'\s+',' ','g'))) STORED;
ALTER TABLE public.disciplinas_catalogo ADD COLUMN is_avaliavel boolean DEFAULT true;
ALTER TABLE public.disciplinas_catalogo ADD UNIQUE(escola_id,nome_norm);
ALTER TABLE public.curriculum_preset_subjects ADD COLUMN subject_type text;
ALTER TABLE public.turmas ADD COLUMN status_validacao text DEFAULT 'ativo',ADD COLUMN status_fecho text DEFAULT 'ABERTO';
GRANT SELECT,INSERT,UPDATE ON public.disciplinas_catalogo TO authenticated;
GRANT SELECT ON public.turmas,public.curriculum_preset_subjects TO authenticated;
GRANT DELETE ON public.curso_matriz TO authenticated;
ALTER TABLE public.disciplinas_catalogo ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_catalog ON public.disciplinas_catalogo TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id() AND public.user_has_role_in_school(escola_id,ARRAY['admin','diretor']));
-- Extend the existing validator double to archive before publishing a revision.
CREATE OR REPLACE FUNCTION internal.curriculo_publish_single(p_school uuid,p_course uuid,p_year uuid,p_version integer,p_rebuild boolean,p_class uuid)
RETURNS TABLE(ok boolean,message text,published_curriculo_id uuid,previous_published_curriculo_id uuid,pendencias jsonb,pendencias_count integer)
LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_old uuid;
BEGIN
 IF current_setting('fixture.fail_class',true)=p_class::text THEN RETURN QUERY SELECT false,'fixture validation failure',NULL::uuid,NULL::uuid,'[]'::jsonb,1; RETURN; END IF;
 UPDATE public.curso_curriculos SET status='archived' WHERE escola_id=p_school AND curso_id=p_course AND ano_letivo_id=p_year AND classe_id=p_class AND status='published' RETURNING id INTO v_old;
 UPDATE public.curso_curriculos SET status='published' WHERE escola_id=p_school AND curso_id=p_course AND ano_letivo_id=p_year AND version=p_version AND classe_id=p_class AND status='draft' RETURNING id INTO v_id;
 IF v_id IS NULL THEN RAISE EXCEPTION 'draft missing'; END IF;
 RETURN QUERY SELECT true,'published',v_id,v_old,'[]'::jsonb,0;
END $$;
-- Isolated batch fixture doubles only the institutional authority, which
-- has its own signed-JWT HTTP contract in the staff authority workflow.
GRANT SELECT ON public.escola_users TO authenticated;
ALTER TABLE public.escola_users ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_own_membership ON public.escola_users FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE FUNCTION public.klasse_institutional_membership_authority(p_school uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('user_id',eu.user_id,'school_id',eu.escola_id,'membership_role',eu.papel,
   'capabilities',CASE WHEN current_setting('fixture.deny_institutional',true)='true' THEN '[]'::jsonb ELSE '["curriculum.manage"]'::jsonb END)
 FROM public.escola_users eu WHERE eu.user_id=auth.uid() AND eu.escola_id=p_school AND eu.papel IN ('diretor','diretor_pedagogico')
$$;
\ir ../../migration_candidates/curriculum_self_service_batch_v1.sql
CREATE FUNCTION public.batch_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
INSERT INTO public.cursos(id,escola_id,nome,codigo) VALUES(batch_id(301),batch_id(1),'Curso A','BA'),(batch_id(302),batch_id(1),'Curso B','BB');
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id) VALUES
(batch_id(311),batch_id(1),batch_id(301),'10',batch_id(31)),
(batch_id(312),batch_id(1),batch_id(302),'11',batch_id(31)),
(batch_id(313),batch_id(1),batch_id(302),'12',batch_id(31));
INSERT INTO public.disciplinas_catalogo(id,escola_id,nome) VALUES(batch_id(320),batch_id(1),'Lingua Estrangeira'),(batch_id(321),batch_id(1),'Ingles'),(batch_id(322),batch_id(2),'Frances');
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status)
SELECT batch_id(n+30),batch_id(1),c.curso_id,c.id,batch_id(31),1,'published'
FROM generate_series(311,313) n JOIN public.classes c ON c.id=batch_id(n);
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,carga_horaria_semanal,obrigatoria,ativo,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,conta_para_media_med)
SELECT batch_id(n+50),batch_id(1),c.curso_id,c.id,batch_id(320),batch_id(n+30),3,3,true,true,'core',ARRAY[1,2,3],true,'inherit_school','completo',true
FROM generate_series(311,313) n JOIN public.classes c ON c.id=batch_id(n);
-- Installed MED preset vocabulary: eletivo is an ordinary elective;
-- estágio must still be rejected by the ordinary-subject self-service.
INSERT INTO public.curriculum_preset_subjects(id,name,subject_type)
VALUES(batch_id(390),'Elective','eletivo'),(batch_id(391),'Internship','estagio');
UPDATE public.curso_matriz SET preset_subject_id=batch_id(390) WHERE id=batch_id(361);
UPDATE public.curso_matriz SET preset_subject_id=batch_id(391) WHERE id=batch_id(363);
INSERT INTO public.turmas(escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo)
SELECT escola_id,curso_id,id,batch_id(31),2026 FROM public.classes WHERE id IN(batch_id(311),batch_id(312));
INSERT INTO public.escola_users VALUES(batch_id(1),batch_id(54),'diretor'),(batch_id(1),batch_id(55),'diretor_pedagogico');
BEGIN;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(54),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $test$
DECLARE scopes jsonb:=jsonb_build_array(jsonb_build_object('cursoId',batch_id(301),'classeId',batch_id(311)),jsonb_build_object('cursoId',batch_id(302),'classeId',batch_id(312)));
 subjects jsonb:='[{"nome":"Ingles","carga":3,"classificacao":"core"},{"nome":"Frances","carga":2,"classificacao":"optativa"}]';
 preview jsonb; applied jsonb;
BEGIN
 IF NOT public.curriculo_self_service_allowed_v1(batch_id(1)) THEN RAISE EXCEPTION 'DIRECTOR_AUTHORITY_MISSING'; END IF;
 PERFORM set_config('fixture.deny_institutional','true',true);
 IF public.curriculo_self_service_allowed_v1(batch_id(1)) THEN RAISE EXCEPTION 'MISSING_CAPABILITY_ACCEPTED'; END IF;
 BEGIN
  PERFORM public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects);
  RAISE EXCEPTION 'MISSING_CAPABILITY_BATCH_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('fixture.deny_institutional','false',true);
 BEGIN
  PERFORM public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),
   jsonb_build_array(jsonb_build_object('cursoId',batch_id(302),'classeId',batch_id(313))),batch_id(320),subjects);
  RAISE EXCEPTION 'SPECIAL_SUBJECT_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULO_SOURCE_REVIEW_REQUIRED' THEN RAISE; END IF; END;
 preview:=public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects);
 IF jsonb_array_length(preview->'scopes')<>2 OR (SELECT count(*) FROM public.curso_curriculos WHERE curso_id IN(batch_id(301),batch_id(302)))<>3
 OR EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE escola_id=batch_id(1) AND nome='Frances')
 THEN RAISE EXCEPTION 'PREVIEW_WROTE_DATA'; END IF;
 BEGIN
  PERFORM public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects,'stale');
  RAISE EXCEPTION 'STALE_ACCEPTED';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM set_config('fixture.fail_class',batch_id(312)::text,true);
 BEGIN
  PERFORM public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects,preview->>'revision');
  RAISE EXCEPTION 'PARTIAL_PUBLICATION_ACCEPTED';
 EXCEPTION WHEN check_violation THEN IF SQLERRM<>'CURRICULO_PUBLICATION_REJECTED' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM public.curso_curriculos WHERE curso_id IN(batch_id(301),batch_id(302)))<>3
 OR EXISTS(SELECT 1 FROM public.disciplinas_catalogo WHERE escola_id=batch_id(1) AND nome='Frances')
 THEN RAISE EXCEPTION 'PARTIAL_ROLLBACK_FAILED'; END IF;
 PERFORM set_config('fixture.fail_class','',true);
 applied:=public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),scopes,batch_id(320),subjects,preview->>'revision');
 IF (applied->>'classes')::integer<>2 OR (SELECT count(*) FROM public.curso_curriculos WHERE curso_id IN(batch_id(301),batch_id(302)) AND status='archived')<>2
 OR (SELECT count(*) FROM public.curso_matriz m JOIN public.curso_curriculos cc ON cc.id=m.curso_curriculo_id WHERE cc.status='published' AND cc.classe_id IN(batch_id(311),batch_id(312)))<>4
 OR (SELECT count(*) FROM public.curso_matriz WHERE id IN(batch_id(361),batch_id(362),batch_id(363)))<>3
 OR (SELECT nome FROM public.disciplinas_catalogo WHERE id=batch_id(320))<>'Lingua Estrangeira'
 OR (SELECT count(*) FROM public.curso_curriculos WHERE classe_id=batch_id(313))<>1
 THEN RAISE EXCEPTION 'SCOPE_OR_HISTORY_CHANGED'; END IF;
 BEGIN
  PERFORM public.curriculo_self_service_batch_v1(batch_id(2),batch_id(32),scopes,batch_id(320),subjects);
  RAISE EXCEPTION 'CROSS_TENANT_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $test$;
RESET ROLE;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(52),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM public.curriculo_self_service_batch_v1(batch_id(1),batch_id(31),'[]',NULL,'[]');
  RAISE EXCEPTION 'PROFESSOR_ACCEPTED';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',batch_id(55),'escola_id',batch_id(1))::text,true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF public.curriculo_self_service_allowed_v1(batch_id(1)) THEN RAISE EXCEPTION 'PEDAGOGICAL_ROLE_PREMATURE_GRANT'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS: batch transaction, cross-course rollback, preview, catalogue isolation, director and tenant guards (fixture doubles)' result;
