-- Candidate, not a historical replay. Exact predecessor checked against both environments.
-- Only expand the scoped archive reader to previously authorised cross-course moves.
BEGIN;
DO $$ BEGIN
 IF md5(pg_get_functiondef('public.klasse_class_organization_history_v1(uuid,uuid,uuid)'::regprocedure)) IS DISTINCT FROM 'f3f70aff3d8f511e4cdd5ace7c39a0e5'
 THEN RAISE EXCEPTION 'COURSE_HISTORY_CONTRACT_CHANGED'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.klasse_class_organization_history_v1(p_school uuid, p_student uuid, p_year uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_year uuid:=p_year; found_years int; result jsonb;
BEGIN
 IF NOT klasse_private.class_organization_allowed(p_school) OR p_student IS NULL
 OR NOT coalesce(cc_security.allowed_aluno(p_school,p_student),false)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Histórico académico indisponível.'; END IF;
 IF v_year IS NULL THEN
   SELECT count(*),min(id::text)::uuid INTO found_years,v_year FROM public.anos_letivos WHERE escola_id=p_school AND ativo AND arquivado_em IS NULL;
   IF found_years<>1 THEN RAISE EXCEPTION USING ERRCODE='23514',MESSAGE='Seleccione o ano lectivo.'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.anos_letivos y WHERE y.id=v_year AND y.escola_id=p_school)
 THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='Ano lectivo indisponível.'; END IF;
 WITH allowed AS MATERIALIZED (
   SELECT r.id,r.created_at,r.source_turma_id,r.target_turma_id,r.source_notes,
     CASE WHEN s.curso_id<>d.curso_id THEN concat_ws(' · ',nullif(sc.nome,''),coalesce(nullif(s.nome,''),nullif(s.turma_codigo,''),'Turma de origem'))
          ELSE coalesce(nullif(s.nome,''),nullif(s.turma_codigo,''),'Turma de origem') END source_name,
     CASE WHEN s.curso_id<>d.curso_id THEN concat_ws(' · ',nullif(dc.nome,''),coalesce(nullif(d.nome,''),nullif(d.turma_codigo,''),'Turma de destino'))
          ELSE coalesce(nullif(d.nome,''),nullif(d.turma_codigo,''),'Turma de destino') END target_name
   FROM internal.course_transfer_reviews_v1 r
   JOIN public.matriculas m ON m.id=r.matricula_id AND m.escola_id=p_school AND m.aluno_id=p_student AND m.session_id=v_year
   JOIN public.turmas s ON s.id=r.source_turma_id AND s.escola_id=p_school AND s.session_id=v_year
   JOIN public.turmas d ON d.id=r.target_turma_id AND d.escola_id=p_school AND d.session_id=v_year
   LEFT JOIN public.cursos sc ON sc.id=s.curso_id AND sc.escola_id=p_school
   LEFT JOIN public.cursos dc ON dc.id=d.curso_id AND dc.escola_id=p_school
   WHERE r.escola_id=p_school AND r.result IS NOT NULL
     AND s.curso_id IS NOT NULL AND d.curso_id IS NOT NULL AND s.classe_id IS NOT NULL AND d.classe_id IS NOT NULL
     AND ((s.curso_id=d.curso_id AND s.classe_id=d.classe_id)
       OR (s.curso_id<>d.curso_id AND s.classe_num IS NOT NULL AND s.classe_num=d.classe_num
           AND internal.course_transfer_actor_v1(p_school)))
     AND cc_security.allowed_turma(p_school,s.id,m.ano_letivo) AND cc_security.allowed_turma(p_school,d.id,m.ano_letivo)
   ORDER BY r.created_at DESC,r.id DESC LIMIT 51
 ), items AS (
   SELECT a.id,a.created_at,a.source_name,a.target_name,
      jsonb_array_length(a.source_notes) note_count,
      (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'discipline',n.value->'mapping'->>'discipline_name','component',n.value->'mapping'->>'component',
        'term',n.value->'assessment'->'trimestre','value',n.value->'note'->'valor',
        'exempt',coalesce(n.value->'note'->'is_isento'='true'::jsonb,false))
        ORDER BY n.value->'mapping'->>'discipline_name',n.value->'assessment'->>'trimestre',n.value->'mapping'->>'component',n.ordinality),'[]'::jsonb)
        FROM jsonb_array_elements(a.source_notes) WITH ORDINALITY n(value,ordinality)) notes
   FROM allowed a ORDER BY a.created_at DESC,a.id DESC LIMIT 50
 )
 SELECT jsonb_build_object('ok',true,'items',coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.created_at DESC,i.id DESC),'[]'::jsonb),
    'has_more',(SELECT count(*) FROM allowed)>50) INTO result FROM items i;
 RETURN result;
END $function$;
COMMIT;
