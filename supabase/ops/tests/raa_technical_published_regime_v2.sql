\set ON_ERROR_STOP on
\ir raa_technical_regime_v1.sql

-- Extend the existing disposable fixture to match the production lineage.
ALTER TABLE public.turmas ADD COLUMN ano_letivo_id uuid;
UPDATE public.turmas SET ano_letivo_id='00000000-0000-4000-8000-000000000060';
DROP TABLE public.curriculum_preset_subjects;
CREATE TABLE public.curriculum_preset_subjects(id uuid PRIMARY KEY,preset_id text);
CREATE TABLE public.curso_curriculos(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,ano_letivo_id uuid,status text);
CREATE TABLE public.curso_matriz(id uuid PRIMARY KEY,escola_id uuid,curso_id uuid,classe_id uuid,curso_curriculo_id uuid,preset_subject_id uuid);
CREATE TABLE public.turma_disciplinas(id uuid PRIMARY KEY,escola_id uuid,turma_id uuid,curso_matriz_id uuid);
CREATE UNIQUE INDEX ON public.turma_disciplinas(escola_id,turma_id,curso_matriz_id);

-- Non-owner callers keep the same tenant boundary.
GRANT SELECT ON public.turmas,public.cursos,public.classes,public.turma_disciplinas,public.curso_matriz,public.curso_curriculos,public.curriculum_preset_subjects TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_regime_academico(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.resolve_regime_academico(uuid) FROM PUBLIC,anon;
ALTER TABLE public.turmas ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoped_read ON public.turmas FOR SELECT TO authenticated
USING (escola_id::text=current_setting('fixture.school',true));

\ir ../../migration_candidates/raa_technical_published_regime_v2.sql

DO $test$
DECLARE
 e uuid:='00000000-0000-4000-8000-000000000010';
 e2 uuid:='00000000-0000-4000-8000-000000000011';
 t uuid:='00000000-0000-4000-8000-000000000030';
 curso uuid:='00000000-0000-4000-8000-000000000001';
 classe uuid:='00000000-0000-4000-8000-000000000020';
 ano uuid:='00000000-0000-4000-8000-000000000060';
 ver uuid:='00000000-0000-4000-8000-000000000061';
 ver2 uuid:='00000000-0000-4000-8000-000000000065';
 ps uuid:='00000000-0000-4000-8000-000000000062';
 ps2 uuid:='00000000-0000-4000-8000-000000000066';
 cm uuid:='00000000-0000-4000-8000-000000000063';
 cm2 uuid:='00000000-0000-4000-8000-000000000067';
 td uuid:='00000000-0000-4000-8000-000000000064';
 td2 uuid:='00000000-0000-4000-8000-000000000068';
 actual jsonb; expected jsonb;
BEGIN
 actual:=public.resolve_regime_academico(t);
 IF actual->>'codigo_regime' IS DISTINCT FROM 'tecnico_regime_por_confirmar'
   OR actual->>'politica_academica' IS DISTINCT FROM 'pendente_homologacao_tecnica'
   OR actual->>'eh_classe_exame' IS DISTINCT FROM 'false' THEN
   RAISE EXCEPTION 'Technical turma without published lineage received a general rule: %',actual; END IF;

 INSERT INTO public.curriculum_preset_subjects VALUES (ps,'tec_construcao_civil'),(ps2,'esg_puniv_cch');
 INSERT INTO public.curso_curriculos VALUES (ver,e,curso,classe,ano,'draft'),(ver2,e,curso,classe,ano,'published');
 INSERT INTO public.curso_matriz VALUES (cm,e,curso,classe,ver,ps),(cm2,e,curso,classe,ver2,ps2);
 INSERT INTO public.turma_disciplinas VALUES (td,e,t,cm);
 IF public.resolve_regime_academico(t)->>'curso_curriculo_id' IS NOT NULL THEN RAISE EXCEPTION 'Draft accepted'; END IF;

 UPDATE public.curso_curriculos SET status='published' WHERE id=ver;
 UPDATE public.cursos SET curriculum_key='esg_puniv_cch',tipo='geral' WHERE id=curso;
 actual:=public.resolve_regime_academico(t);
 IF actual->>'codigo_regime' IS DISTINCT FROM 'tecnico_medio_12'
   OR actual->>'curso_curriculo_id' IS DISTINCT FROM ver::text
   OR actual->>'eh_classe_exame' IS DISTINCT FROM 'false'
   OR actual#>>'{formula_mfd,tipo}' IS DISTINCT FROM 'politica_tecnica_pendente' THEN
   RAISE EXCEPTION 'Published technical lineage did not override stale course metadata: %',actual; END IF;

 INSERT INTO public.turma_disciplinas VALUES (td2,e,t,cm2);
 IF public.resolve_regime_academico(t)->>'codigo_regime' IS DISTINCT FROM 'tecnico_regime_por_confirmar' THEN
   RAISE EXCEPTION 'Mixed versions or presets fell through to general'; END IF;
 DELETE FROM public.turma_disciplinas WHERE id=td2;

 UPDATE public.curso_curriculos SET escola_id=e2 WHERE id=ver;
 IF public.resolve_regime_academico(t)->>'codigo_regime' IS DISTINCT FROM 'tecnico_regime_por_confirmar' THEN
   RAISE EXCEPTION 'Cross-tenant curricular version accepted'; END IF;
 UPDATE public.curso_curriculos SET escola_id=e,ano_letivo_id=ver2 WHERE id=ver;
 IF public.resolve_regime_academico(t)->>'codigo_regime' IS DISTINCT FROM 'tecnico_regime_por_confirmar' THEN
   RAISE EXCEPTION 'Wrong academic year accepted'; END IF;
 UPDATE public.curso_curriculos SET ano_letivo_id=ano WHERE id=ver;

 UPDATE public.curso_matriz SET preset_subject_id=ps2 WHERE id=cm;
 expected:=public.resolve_regime_academico_atributos('secundario',12,NULL,NULL,'12ª Classe A',NULL,'esg_puniv_cch');
 IF public.resolve_regime_academico(t) IS DISTINCT FROM expected THEN RAISE EXCEPTION 'General education changed'; END IF;
 UPDATE public.curso_matriz SET preset_subject_id=ps WHERE id=cm;
 IF has_function_privilege('anon','public.resolve_regime_academico(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Anon ACL broadened'; END IF;
END
$test$;

SET ROLE authenticated;
DO $rls$
DECLARE t uuid:='00000000-0000-4000-8000-000000000030';
BEGIN
 PERFORM set_config('fixture.school','00000000-0000-4000-8000-000000000011',true);
 IF public.resolve_regime_academico(t) IS NOT NULL THEN RAISE EXCEPTION 'Foreign turma visible'; END IF;
 PERFORM set_config('fixture.school','00000000-0000-4000-8000-000000000010',true);
 IF public.resolve_regime_academico(t)->>'codigo_regime' IS DISTINCT FROM 'tecnico_medio_12' THEN
   RAISE EXCEPTION 'Authorized turma not resolved'; END IF;
END
$rls$;
RESET ROLE;
SELECT 'RAA_TECHNICAL_PUBLISHED_REGIME_PASSED' AS marker;
