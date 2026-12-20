-- Scoped projection of the existing occupancy MV wrapper; no live enrollment aggregation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$ BEGIN
 IF to_regclass('public.vw_ocupacao_turmas') IS NULL OR to_regprocedure('public.klasse_pedagogical_occupancy_v1(uuid,uuid,integer,integer,text,text,text,numeric,numeric)') IS NOT NULL THEN
 RAISE EXCEPTION 'PEDAGOGICAL_OCCUPANCY_BASELINE_CHANGED'; END IF;
END $preflight$;
CREATE FUNCTION public.klasse_pedagogical_occupancy_v1(p_school uuid,p_year uuid,p_page integer,p_size integer,p_class text DEFAULT NULL,p_shift text DEFAULT NULL,p_status text DEFAULT NULL,p_min numeric DEFAULT NULL,p_max numeric DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $reader$
DECLARE a jsonb; result jsonb; total bigint; choices jsonb;
BEGIN
 a:=public.klasse_institutional_membership_authority(p_school);
 IF p_school IS DISTINCT FROM public.current_tenant_escola_id() OR auth.uid() IS NULL
 OR a->>'user_id' IS DISTINCT FROM auth.uid()::text OR a->>'school_id' IS DISTINCT FROM p_school::text
 OR a->>'membership_role' IS DISTINCT FROM 'diretor_pedagogico' OR NOT coalesce(a->'capabilities' ? 'classes.read',false)
 OR NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.escola_id=p_school AND y.id=p_year AND y.ativo AND y.arquivado_em IS NULL)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_OCCUPANCY_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 10000 OR p_size IS NULL OR p_size NOT BETWEEN 1 AND 50
 OR length(coalesce(p_class,''))>100 OR length(coalesce(p_shift,''))>30
 OR (p_status IS NOT NULL AND p_status NOT IN ('ideal','disponivel','cheia','superlotada'))
 OR (p_min IS NOT NULL AND p_min NOT BETWEEN 0 AND 10000) OR (p_max IS NOT NULL AND p_max NOT BETWEEN 0 AND 10000)
 OR (p_min IS NOT NULL AND p_max IS NOT NULL AND p_min>p_max)
 THEN RAISE EXCEPTION 'PEDAGOGICAL_OCCUPANCY_FILTER_INVALID' USING ERRCODE='22023'; END IF;
 WITH scoped AS MATERIALIZED (
 SELECT v.id,v.escola_id,v.nome,v.classe,v.turno,v.sala,v.capacidade_maxima,v.total_matriculas_ativas,v.ocupacao_percentual,v.status_ocupacao
 FROM public.vw_ocupacao_turmas v JOIN public.turmas t ON t.id=v.id AND t.escola_id=v.escola_id
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
 WHERE v.escola_id=p_school AND t.session_id=p_year AND t.ano_letivo_id=p_year
 AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
 ), filtered AS (
 SELECT * FROM scoped WHERE (p_class IS NULL OR classe=p_class) AND (p_shift IS NULL OR turno=p_shift)
 AND (p_status IS NULL OR status_ocupacao=p_status) AND (p_min IS NULL OR ocupacao_percentual>=p_min) AND (p_max IS NULL OR ocupacao_percentual<=p_max)
 ), page AS (SELECT * FROM filtered ORDER BY classe,turno,nome,id LIMIT p_size OFFSET (p_page-1)*p_size),
 classes AS (SELECT DISTINCT classe FROM scoped WHERE classe IS NOT NULL ORDER BY classe LIMIT 201)
 SELECT (SELECT count(*) FROM filtered),
 coalesce((SELECT jsonb_agg(to_jsonb(page) ORDER BY classe,turno,nome,id) FROM page),'[]'::jsonb),
 coalesce((SELECT jsonb_agg(classe ORDER BY classe) FROM classes),'[]'::jsonb) INTO total,result,choices;
 IF jsonb_array_length(choices)>200 THEN RAISE EXCEPTION 'PEDAGOGICAL_OCCUPANCY_OPTIONS_TOO_LARGE' USING ERRCODE='54000'; END IF;
 RETURN jsonb_build_object('items',result,'total',total,'classes',choices,'year_id',p_year);
END $reader$;
REVOKE ALL ON FUNCTION public.klasse_pedagogical_occupancy_v1(uuid,uuid,integer,integer,text,text,text,numeric,numeric) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.klasse_pedagogical_occupancy_v1(uuid,uuid,integer,integer,text,text,text,numeric,numeric) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
