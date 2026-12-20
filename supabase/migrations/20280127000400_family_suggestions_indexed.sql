-- Read-only sibling suggestions; no changes to memberships, tuition, or payments.
-- Deterministic normalization, independent of unaccent dictionaries or extensions.
BEGIN;
CREATE FUNCTION public.klasse_family_name_v1(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
 SELECT CASE WHEN length(n) BETWEEN 3 AND 200 AND n LIKE '% %'
   AND n !~ '^(nao|sem|desconhecido|ignorado)( |$)' THEN n END
 FROM (SELECT btrim(regexp_replace(lower(regexp_replace(normalize(coalesce(p_value,''), NFD),
   U&'[\0300-\036f]', '', 'g') COLLATE "C"), '[^a-z0-9]+', ' ', 'g')) AS n) s;
$$;
CREATE FUNCTION public.klasse_family_phone_v1(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
 SELECT CASE WHEN n ~ '^9[0-9]{8}$' AND n !~ '^([0-9])\1{8}$' THEN n END
 FROM (SELECT regexp_replace(regexp_replace(coalesce(p_value,''),'[^0-9]','','g'),
  '^(00244|244)([0-9]{9})$', '\2') AS n) s;
$$;
-- RLS can prevent non-leakproof expression predicates from becoming index conditions.
-- Stored generated keys allow leakproof equality without bypassing RLS.
-- Single ALTER rewrites alunos once; schedule this migration outside peak traffic.
ALTER TABLE public.alunos
 ADD COLUMN family_pai_key text GENERATED ALWAYS AS (public.klasse_family_name_v1(pai_nome)) STORED,
 ADD COLUMN family_mae_key text GENERATED ALWAYS AS (public.klasse_family_name_v1(mae_nome)) STORED,
 ADD COLUMN family_guardian_key text GENERATED ALWAYS AS (public.klasse_family_name_v1(encarregado_nome)) STORED,
 ADD COLUMN family_phone_key text GENERATED ALWAYS AS (public.klasse_family_phone_v1(encarregado_telefone)) STORED;
CREATE INDEX idx_alunos_family_parents_v1 ON public.alunos
 (escola_id, family_pai_key, family_mae_key) WHERE deleted_at IS NULL;
CREATE INDEX idx_alunos_family_father_phone_v1 ON public.alunos
 (escola_id, family_pai_key, family_phone_key) WHERE deleted_at IS NULL;
CREATE INDEX idx_alunos_family_mother_phone_v1 ON public.alunos
 (escola_id, family_mae_key, family_phone_key) WHERE deleted_at IS NULL;
CREATE INDEX idx_alunos_family_guardian_phone_v1 ON public.alunos
 (escola_id, family_guardian_key, family_phone_key) WHERE deleted_at IS NULL;
CREATE FUNCTION public.klasse_sugerir_irmaos_v1(p_escola_id uuid,p_aluno_id uuid)
RETURNS TABLE(aluno_id uuid,nome text,reason text)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE
 v_pai text; v_mae text; v_guardian text; v_phone text;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(public.user_has_role_in_school(p_escola_id,
 ARRAY['admin_escola','admin','secretaria','financeiro','admin_financeiro','staff_admin']),false) THEN
   RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE='42501';
 END IF;
 SELECT a.family_pai_key,a.family_mae_key,
  a.family_guardian_key,a.family_phone_key
 INTO v_pai,v_mae,v_guardian,v_phone
 FROM public.alunos a WHERE a.id=p_aluno_id AND a.escola_id=p_escola_id AND a.deleted_at IS NULL;
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY
 WITH parents AS MATERIALIZED (
 SELECT a.id FROM public.alunos a
 WHERE a.escola_id=p_escola_id AND a.deleted_at IS NULL
   AND v_pai IS NOT NULL AND v_mae IS NOT NULL
   AND a.family_pai_key=v_pai AND a.family_mae_key=v_mae
 LIMIT 13
),
father_phone AS MATERIALIZED (
 SELECT a.id FROM public.alunos a
 WHERE a.escola_id=p_escola_id AND a.deleted_at IS NULL
   AND v_pai IS NOT NULL AND v_phone IS NOT NULL
   AND a.family_pai_key=v_pai AND a.family_phone_key=v_phone
 LIMIT 13
),
mother_phone AS MATERIALIZED (
 SELECT a.id FROM public.alunos a
 WHERE a.escola_id=p_escola_id AND a.deleted_at IS NULL
   AND v_mae IS NOT NULL AND v_phone IS NOT NULL
   AND a.family_mae_key=v_mae AND a.family_phone_key=v_phone
 LIMIT 13
),
guardian_phone AS MATERIALIZED (
 SELECT a.id FROM public.alunos a
 WHERE a.escola_id=p_escola_id AND a.deleted_at IS NULL
   AND v_guardian IS NOT NULL AND v_phone IS NOT NULL
   AND a.family_guardian_key=v_guardian AND a.family_phone_key=v_phone
 LIMIT 13
),
 matches AS (SELECT id, 3 AS strength FROM parents WHERE (SELECT count(*) FROM parents) BETWEEN 2 AND 12
 UNION ALL
 SELECT id, 2 AS strength FROM father_phone WHERE (SELECT count(*) FROM father_phone) BETWEEN 2 AND 12
 UNION ALL
 SELECT id, 2 AS strength FROM mother_phone WHERE (SELECT count(*) FROM mother_phone) BETWEEN 2 AND 12
 UNION ALL
 SELECT id, 1 AS strength FROM guardian_phone WHERE (SELECT count(*) FROM guardian_phone) BETWEEN 2 AND 12),
 ranked AS (SELECT m.id,max(m.strength) AS strength FROM matches m WHERE m.id<>p_aluno_id GROUP BY m.id)
 SELECT a.id,coalesce(nullif(a.nome_completo,''),a.nome,'Aluno')::text,
 CASE r.strength WHEN 3 THEN 'Mesmos pais declarados' WHEN 2 THEN 'Filiação e contacto coincidentes'
 ELSE 'Mesmo encarregado e contacto' END::text
 FROM ranked r JOIN public.alunos a ON a.id=r.id AND a.escola_id=p_escola_id AND a.deleted_at IS NULL
 ORDER BY r.strength DESC,a.id LIMIT 12;
END;
$$;
REVOKE ALL ON FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.klasse_sugerir_irmaos_v1(uuid,uuid) TO authenticated;
COMMIT;
