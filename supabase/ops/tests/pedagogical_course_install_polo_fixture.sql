-- Disposable PG17 extension only, after the exact 0667 fixture and tests.
-- Do not execute the p667 candidate before its independent approval.
SET search_path=pg_catalog,public;
DROP POLICY curriculum_writer_version_insert ON public.curso_curriculos;
DROP POLICY curriculum_writer_matrix_insert ON public.curso_matriz;
CREATE TYPE public.curriculo_status AS ENUM('draft','published','archived');
ALTER TABLE public.curso_curriculos ALTER COLUMN status TYPE public.curriculo_status USING status::public.curriculo_status;
-- Reproduce the hosted policy expressions, not a simplified bypass.
CREATE POLICY curriculum_writer_version_insert ON public.curso_curriculos FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(curriculo_self_service_allowed_v1(escola_id) AND status='draft' AND created_by=safe_auth_uid()
 AND EXISTS(SELECT 1 FROM anos_letivos y WHERE y.id=curso_curriculos.ano_letivo_id AND y.escola_id=curso_curriculos.escola_id AND y.ativo));
CREATE POLICY curriculum_writer_matrix_insert ON public.curso_matriz FOR INSERT TO klasse_curriculum_writer
 WITH CHECK(curriculo_self_service_allowed_v1(escola_id) AND EXISTS(SELECT 1 FROM curso_curriculos c WHERE c.id=curso_matriz.curso_curriculo_id AND c.escola_id=curso_matriz.escola_id AND c.status='draft'));
CREATE POLICY curriculum_catalogue_insert ON public.disciplinas_catalogo AS RESTRICTIVE FOR INSERT TO authenticated,klasse_curriculum_writer
 WITH CHECK(curriculo_self_service_allowed_v1(escola_id));
CREATE POLICY curriculum_writer_lock ON public.disciplinas_catalogo FOR UPDATE TO klasse_curriculum_writer USING(curriculo_self_service_allowed_v1(escola_id)) WITH CHECK(false);
CREATE POLICY fixture_auth_catalogue_insert ON public.disciplinas_catalogo FOR INSERT TO authenticated WITH CHECK(escola_id=current_tenant_escola_id());
GRANT INSERT ON public.disciplinas_catalogo TO authenticated;
INSERT INTO public.curriculum_presets(id,class_min,class_max,name,category,course_code) VALUES
 ('test_polo_ok',10,12,'Oferta integral','ESG_PUNIV','POLOA'),
 ('test_polo_fail',10,12,'Oferta sem MED','ESG_CICLO1','POLOB'),
 ('test_polo_denied',10,12,'Oferta bloqueada','ESG_PUNIV','POLOC');
INSERT INTO public.curriculum_preset_subjects(preset_id,grade_level,name,weekly_hours,conta_para_media_med,is_active)
 SELECT id,'10ª Classe','Disciplina '||course_code,4,true,true FROM public.curriculum_presets WHERE id LIKE 'test_polo_%';
INSERT INTO public.curriculum_preset_calendar_contract
 SELECT id,CASE WHEN id='test_polo_fail' THEN 'missing' ELSE 'geral' END,'secundario' FROM public.curriculum_presets WHERE id LIKE 'test_polo_%';
UPDATE cc_security.enforced_schools SET enabled=true;
-- Ensure both active poles are allocated to the fixture principal.
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
 SELECT '00000000-0000-4000-8000-000000000001'::uuid,'10000000-0000-4000-8000-000000000001'::uuid,p.id
 FROM public.escola_polos p WHERE p.escola_id='00000000-0000-4000-8000-000000000001' AND p.ativo
 AND NOT EXISTS(SELECT 1 FROM public.escola_user_polos up WHERE up.escola_id=p.escola_id AND up.polo_id=p.id AND up.user_id='10000000-0000-4000-8000-000000000001');
INSERT INTO auth.sessions(id,user_id) VALUES('11000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001') ON CONFLICT(id) DO NOTHING;
