\set ON_ERROR_STOP on
-- Run ONLY on a newly created disposable database; no historical migration replay.
\ir class_direction_atomic_pg17.sql
-- Match production access paths and exercise the real enabled curricular gate.
ALTER TABLE public.curso_matriz ADD COLUMN obrigatoria boolean DEFAULT true, ADD COLUMN grupo_opcao_turma text;
CREATE TABLE internal.matricula_curricular_opcoes(matricula_id uuid,turma_disciplina_id uuid,escola_id uuid,turma_id uuid,session_id uuid,curso_matriz_id uuid,selected boolean,PRIMARY KEY(matricula_id,turma_disciplina_id));
CREATE INDEX ON internal.matricula_curricular_opcoes(turma_disciplina_id,matricula_id);
CREATE INDEX ON public.matriculas(escola_id,session_id,turma_id,status,ativo,aluno_id);
CREATE INDEX ON public.matriculas(escola_id,turma_id,id);
CREATE UNIQUE INDEX ON public.turma_disciplinas(escola_id,turma_id,curso_matriz_id);
CREATE UNIQUE INDEX ON internal.mv_boletim_por_matricula(escola_id,matricula_id,disciplina_id,trimestre);
DROP FUNCTION internal.matricula_curricular_eligible_v1(uuid,uuid,uuid);
CREATE OR REPLACE FUNCTION internal.matricula_curricular_enabled_v1()
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ SELECT true $function$
;

CREATE OR REPLACE FUNCTION internal.matricula_curricular_offers_v1(p_school uuid, p_enrollment uuid)
 RETURNS TABLE(offering_id uuid, disciplina_id uuid, matrix_id uuid, obrigatoria boolean, selected boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 SELECT td.id,cm.disciplina_id,cm.id,(cm.obrigatoria IS DISTINCT FROM false OR cm.grupo_opcao_turma IS NOT NULL),
   CASE WHEN (cm.obrigatoria IS DISTINCT FROM false OR cm.grupo_opcao_turma IS NOT NULL) OR NOT internal.matricula_curricular_enabled_v1() THEN true
        WHEN NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes x WHERE x.matricula_id=m.id) THEN true
        ELSE coalesce(o.selected,false) END
 FROM public.matriculas m
 JOIN public.turma_disciplinas td ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
 LEFT JOIN internal.matricula_curricular_opcoes o ON o.matricula_id=m.id AND o.turma_disciplina_id=td.id
 AND o.escola_id=m.escola_id AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.curso_matriz_id=cm.id
 WHERE m.id=p_enrollment AND m.escola_id=p_school
$function$
;

CREATE OR REPLACE FUNCTION internal.matricula_curricular_eligible_v1(p_school uuid, p_enrollment uuid, p_offering uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF NOT internal.matricula_curricular_enabled_v1() OR NOT EXISTS(
   SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
 ) THEN RETURN true; END IF;
 IF EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o WHERE o.matricula_id=p_enrollment
   AND NOT EXISTS(SELECT 1 FROM public.matriculas m JOIN public.turma_disciplinas td
     ON td.escola_id=m.escola_id AND td.turma_id=m.turma_id
     JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
     WHERE m.id=p_enrollment AND m.escola_id=p_school AND o.escola_id=m.escola_id
       AND o.turma_id=m.turma_id AND o.session_id=m.session_id AND o.turma_disciplina_id=td.id
       AND o.curso_matriz_id=cm.id AND cm.obrigatoria=false AND cm.grupo_opcao_turma IS NULL))
 OR EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE NOT f.obrigatoria AND NOT EXISTS(SELECT 1 FROM internal.matricula_curricular_opcoes o
     WHERE o.matricula_id=p_enrollment AND o.turma_disciplina_id=f.offering_id))
 THEN RAISE EXCEPTION 'CURRICULAR_SELECTION_CONTEXT_CHANGED' USING ERRCODE='40001'; END IF;
 RETURN EXISTS(SELECT 1 FROM internal.matricula_curricular_offers_v1(p_school,p_enrollment) f
   WHERE f.offering_id=p_offering AND f.selected);
END $function$
;

-- 20 tenants x 24 classes; target school ~1,040 students including stress classes.
CREATE TEMP TABLE bench_classes AS
SELECT s,c,CASE WHEN s=1 THEN '00000000-0000-0000-0000-000000000001'::uuid ELSE md5('school-'||s)::uuid END escola,
 CASE WHEN s=1 THEN '00000000-0000-0000-0000-000000000031'::uuid ELSE md5('year-'||s)::uuid END ano,
 md5('class-'||s||'-'||c)::uuid turma,
 CASE WHEN s=1 AND c=2 THEN 60 WHEN s=1 AND c=3 THEN 100 ELSE 40 END size
FROM generate_series(1,20) s CROSS JOIN generate_series(1,24) c;
INSERT INTO public.anos_letivos(id,escola_id,ativo)
SELECT DISTINCT ano,escola,true FROM bench_classes WHERE s<>1;
INSERT INTO public.turmas(id,escola_id,ano_letivo_id,nome,diretor_turma_id)
SELECT turma,escola,ano,'Benchmark '||c,CASE WHEN s=1 AND c<=3 THEN '00000000-0000-0000-0000-000000000022'::uuid ELSE NULL END FROM bench_classes;
INSERT INTO public.disciplinas_catalogo
SELECT md5('subject-'||d)::uuid,'Disciplina '||d FROM generate_series(1,12) d;
INSERT INTO public.curso_matriz(id,escola_id,disciplina_id,obrigatoria)
SELECT md5('matrix-'||s||'-'||d)::uuid,escola,md5('subject-'||d)::uuid,d<=10
FROM (SELECT DISTINCT s,escola FROM bench_classes) a CROSS JOIN generate_series(1,12) d;
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id)
SELECT md5('offer-'||s||'-'||c||'-'||d)::uuid,escola,turma,md5('matrix-'||s||'-'||d)::uuid FROM bench_classes CROSS JOIN generate_series(1,12) d;
INSERT INTO public.matriculas
SELECT md5('enrollment-'||s||'-'||c||'-'||n)::uuid,escola,turma,md5('student-'||s||'-'||c||'-'||n)::uuid,2026,ano,true,'ativo'
FROM bench_classes CROSS JOIN LATERAL generate_series(1,size) n;
-- Every benchmark enrollment has explicit choices, one selected and one declined.
INSERT INTO internal.matricula_curricular_opcoes
SELECT m.id,td.id,m.escola_id,m.turma_id,m.session_id,cm.id,cm.disciplina_id=md5('subject-11')::uuid
FROM public.matriculas m JOIN bench_classes bc ON bc.turma=m.turma_id
JOIN public.turma_disciplinas td ON td.turma_id=m.turma_id AND td.escola_id=m.escola_id
JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND NOT cm.obrigatoria;
-- Represent a populated materialized projection, including partial and zero grades.
INSERT INTO internal.mv_boletim_por_matricula(escola_id,matricula_id,turma_id,aluno_id,ano_letivo,disciplina_id,disciplina_nome,trimestre,nota_final,status,needs_config,has_missing,conta_para_media_med,total_avaliacoes,missing_count)
SELECT m.escola_id,m.id,m.turma_id,m.aluno_id,m.ano_letivo,cm.disciplina_id,dc.nome,tr,
 CASE WHEN get_byte(uuid_send(m.id),0)%10=0 THEN 0 ELSE 14 END,
 NULL,false,get_byte(uuid_send(m.id),0)%5=0,true,3,CASE WHEN get_byte(uuid_send(m.id),0)%5=0 THEN 1 ELSE 0 END
FROM public.matriculas m JOIN bench_classes bc ON bc.turma=m.turma_id
JOIN public.turma_disciplinas td ON td.turma_id=m.turma_id AND td.escola_id=m.escola_id
JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.disciplina_id<>md5('subject-12')::uuid
JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id
CROSS JOIN generate_series(1,3) tr;
ANALYZE;
SELECT count(*) AS synthetic_enrollments FROM public.matriculas m JOIN bench_classes bc ON bc.turma=m.turma_id;
SELECT count(*) AS snapshot_rows FROM internal.mv_boletim_por_matricula;
GRANT SELECT ON bench_classes TO authenticated;
SET ROLE authenticated;
SELECT set_config('fixture.school','00000000-0000-0000-0000-000000000001',false),set_config('fixture.actor','00000000-0000-0000-0000-000000000012',false),set_config('fixture.live','true',false);
-- Five measured warm calls after one warmup; record real SQL elapsed time.
DO $bench$
DECLARE item record; j int; t timestamptz; elapsed numeric; samples numeric[]; result jsonb; p95 numeric;
BEGIN
 FOR item IN SELECT turma,size FROM bench_classes WHERE s=1 AND c<=3 ORDER BY size LOOP
  samples:='{}';
  FOR j IN 0..5 LOOP
   t:=clock_timestamp();
   result:=public.read_directed_class_overview('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000031',item.turma,'00000000-0000-0000-0000-000000000081');
   elapsed:=extract(epoch FROM clock_timestamp()-t)*1000;
   IF (result->>'alunos')::int<>item.size OR jsonb_array_length(result->'disciplinas')<>12 OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(result->'disciplinas') d WHERE d->>'nome'='Disciplina 12' AND (d->>'elegiveis')::int=0) THEN RAISE EXCEPTION 'Incorrect benchmark result: %',result; END IF;
   IF j>0 THEN samples:=array_append(samples,elapsed); END IF;
  END LOOP;
  SELECT percentile_cont(0.95) WITHIN GROUP (ORDER BY n) INTO p95 FROM unnest(samples) n;
  RAISE NOTICE 'BENCH size=% samples_ms=% p95_ms=%',item.size,samples,round(p95,2);
 END LOOP;
END $bench$;
EXPLAIN (ANALYZE,BUFFERS) SELECT public.read_directed_class_overview('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000031',md5('class-1-3')::uuid,'00000000-0000-0000-0000-000000000081');
RESET ROLE;

-- Prove the once-per-enrollment probe does not bypass the canonical stale
-- selection error: remove exactly one of the required optional choices.
BEGIN;
DELETE FROM internal.matricula_curricular_opcoes
WHERE matricula_id=md5('enrollment-1-1-1')::uuid
  AND turma_disciplina_id=md5('offer-1-1-12')::uuid;
SET LOCAL ROLE authenticated;
DO $stale$
BEGIN
 BEGIN
  PERFORM public.read_directed_class_overview('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000031',md5('class-1-1')::uuid,'00000000-0000-0000-0000-000000000081');
  RAISE EXCEPTION 'stale curricular selection accepted';
 EXCEPTION WHEN serialization_failure THEN
  IF SQLERRM <> 'CURRICULAR_SELECTION_CONTEXT_CHANGED' THEN RAISE; END IF;
 END;
END $stale$;
ROLLBACK;
SELECT 'CURRICULAR_STALE_SELECTION_REJECTED' AS result;
