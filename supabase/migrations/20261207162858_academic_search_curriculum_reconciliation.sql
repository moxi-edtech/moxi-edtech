-- Incremental academic search reconciliation. Preserve existing ACLs and invoker semantics.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';

CREATE OR REPLACE VIEW public.vw_search_classes WITH (security_invoker=true) AS
SELECT cl.id, cl.escola_id, 'classe'::text AS type, cl.nome AS label,
       COALESCE(NULLIF(concat_ws(' · ', co.nome, cl.numero::text), ''), cl.nivel, '') AS highlight,
       concat_ws(' ', cl.nome, cl.descricao, cl.nivel, cl.numero::text,
                 CASE WHEN cl.numero IS NOT NULL THEN cl.numero::text || ' Classe' END,
                 co.nome, yrs.years) AS search_text,
       cl.created_at AS updated_at, cl.created_at
FROM public.classes cl
LEFT JOIN public.cursos co ON co.id=cl.curso_id AND co.escola_id=cl.escola_id
LEFT JOIN LATERAL (
  SELECT string_agg(DISTINCT a.ano::text || '/' || (a.ano+1)::text, ' ') AS years
  FROM public.curso_curriculos cc
  JOIN public.anos_letivos a ON a.id=cc.ano_letivo_id AND a.escola_id=cc.escola_id
  WHERE cc.escola_id=cl.escola_id AND cc.curso_id=cl.curso_id
    AND cc.classe_id=cl.id AND cc.status='published'
) yrs ON true;

CREATE OR REPLACE VIEW public.vw_search_turmas WITH (security_invoker=true) AS
SELECT t.id, t.escola_id, 'turma'::text AS type, t.nome AS label,
       COALESCE(t.turma_codigo, t.turma_code, t.turno) AS highlight,
       concat_ws(' ', t.nome, t.turma_codigo, t.turma_code, t.turno,
                 cl.nome, cl.numero::text,
                 CASE WHEN cl.numero IS NOT NULL THEN cl.numero::text || ' Classe' END,
                 co.nome, a.ano::text,
                 CASE WHEN a.ano IS NOT NULL THEN a.ano::text || '/' || (a.ano+1)::text END) AS search_text,
       COALESCE(t.updated_at,t.created_at) AS updated_at, t.created_at
FROM public.turmas t
LEFT JOIN public.classes cl
  ON cl.id=t.classe_id AND cl.escola_id=t.escola_id AND cl.curso_id=t.curso_id
LEFT JOIN public.cursos co ON co.id=t.curso_id AND co.escola_id=t.escola_id
LEFT JOIN public.anos_letivos a
  ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id AND a.id=t.session_id;

COMMIT;
