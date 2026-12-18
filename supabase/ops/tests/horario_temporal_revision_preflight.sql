-- Read-only rollout preflight. Run on the existing schema before the candidate.
-- No public RPC, no grants and no mutations.
WITH refs AS (
 SELECT q.escola_id,q.slot_id,
 count(*) FILTER (WHERE v.status='draft') AS draft_lessons,
 count(*) FILTER (WHERE v.status='publicada') AS published_lessons,
 count(*) FILTER (WHERE v.status='arquivada') AS archived_lessons,
 count(DISTINCT v.turma_id) FILTER (WHERE v.status='publicada') AS published_classes
 FROM public.quadro_horarios q
 JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id)
 GROUP BY 1,2
), substitutions AS (
 SELECT slot_id,count(*) AS total FROM public.substituicoes_professores GROUP BY slot_id
)
SELECT s.escola_id,s.turno_id,s.dia_semana,
 count(*) AS slots,
 count(*) FILTER (WHERE coalesce(r.published_lessons,0)+coalesce(r.archived_lessons,0)>0) AS protected_slots,
 sum(coalesce(r.draft_lessons,0)) AS draft_lessons,
 sum(coalesce(r.published_lessons,0)) AS published_lessons,
 sum(coalesce(r.archived_lessons,0)) AS archived_lessons,
 sum(coalesce(sub.total,0)) AS substitution_refs
FROM public.horario_slots s
LEFT JOIN refs r ON (r.escola_id,r.slot_id)=(s.escola_id,s.id)
LEFT JOIN substitutions sub ON sub.slot_id=s.id
GROUP BY 1,2,3 ORDER BY 1,2,3;

-- All DB-level consumers need classification: current configuration, versioned
-- lesson joins, or both. Do not blindly add retired_at IS NULL to historic joins.
SELECT n.nspname AS schema,p.proname AS routine,pg_get_function_identity_arguments(p.oid) AS args
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname IN ('public','internal') AND p.prokind='f' AND p.prosrc ILIKE '%horario_slots%'
ORDER BY 1,2,3;

-- Actual referencing FKs; substitution history must also remain stable.
SELECT conrelid::regclass AS dependent_table, conname,pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint WHERE confrelid='public.horario_slots'::regclass
ORDER BY 1,2;
