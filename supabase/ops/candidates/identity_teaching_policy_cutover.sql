-- Forward candidate after identity_legacy_role_revocation.sql.
-- Only the three reviewed SELECT policies, never a table-wide blanket deny.
-- Preserve each independent management, student and class-direction branch.
-- Requires explicit rollout approval and real JWT parity before installation.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $body$
DECLARE r record; original text; revised text; anchor text; replacement text;
BEGIN
 IF to_regprocedure('public.klasse_identity_legacy_role_allowed(uuid,text)') IS NULL
 THEN RAISE EXCEPTION 'IDENTITY_ROLE_FENCE_MISSING'; END IF;
 FOR r IN SELECT * FROM (VALUES
 ('pauta_conclusoes','pauta_conclusoes_professor_select','ea088c4097a837b2ba34cef8b338cd46'),
 ('calendario_avaliacoes','calendario_avaliacoes_professor','e81642e5bd69fe821fc0dcc9f532df10'),
 ('school_offering_med_year_profiles','annual_med_portal_reader','e570ccf05f18a93d7f63710caff5e6bb')
 ) AS v(table_name,policy_name,expected_hash)
 LOOP
 SELECT p.qual INTO original FROM pg_policies p
 WHERE p.schemaname='public' AND p.tablename=r.table_name AND p.policyname=r.policy_name
 AND p.cmd='SELECT' AND p.permissive='PERMISSIVE' AND p.roles=ARRAY['authenticated']::name[] AND p.with_check IS NULL;
 IF original IS NULL OR md5(original) IS DISTINCT FROM r.expected_hash
 THEN RAISE EXCEPTION 'IDENTITY_POLICY_BASELINE_DRIFT: %.%',r.table_name,r.policy_name; END IF;
 revised:=original;
 IF r.table_name='pauta_conclusoes' THEN
 revised:='public.klasse_identity_legacy_role_allowed(pauta_conclusoes.escola_id,''teacher'') AND ('||original||')';
 ELSIF r.table_name='calendario_avaliacoes' THEN
 -- Each path has its own gate, so a separately delegated class director
 -- does not lose that function when teaching alone is revoked.
 FOR anchor,replacement IN SELECT * FROM (VALUES
 ('WHERE ((tdp.escola_id = p.escola_id)','WHERE (public.klasse_identity_legacy_role_allowed(calendario_avaliacoes.escola_id,''teacher'') AND (tdp.escola_id = p.escola_id)'),
 ('WHERE ((td.id = calendario_avaliacoes.turma_disciplina_id)','WHERE (public.klasse_identity_legacy_role_allowed(calendario_avaliacoes.escola_id,''teacher'') AND (td.id = calendario_avaliacoes.turma_disciplina_id)'),
 ('WHERE ((t.id = calendario_avaliacoes.turma_id)','WHERE (public.klasse_identity_legacy_role_allowed(calendario_avaliacoes.escola_id,''class_director'') AND (t.id = calendario_avaliacoes.turma_id)')
 ) AS v(a,b)
 LOOP
 IF (length(revised)-length(replace(revised,anchor,'')))<>length(anchor)
 THEN RAISE EXCEPTION 'IDENTITY_POLICY_ANCHOR_DRIFT: %.%',r.table_name,r.policy_name; END IF;
 revised:=replace(revised,anchor,replacement);
 END LOOP;
 ELSE
 -- Annual reader has a separate student/guardian branch; leave it intact.
 FOR anchor,replacement IN SELECT * FROM (VALUES
 ('(t.diretor_turma_id = p.id)','(public.klasse_identity_legacy_role_allowed(school_offering_med_year_profiles.escola_id,''class_director'') AND t.diretor_turma_id = p.id)'),
 ('WHERE ((td.escola_id = t.escola_id)','WHERE (public.klasse_identity_legacy_role_allowed(school_offering_med_year_profiles.escola_id,''teacher'') AND (td.escola_id = t.escola_id)')
 ) AS v(a,b)
 LOOP
 IF (length(revised)-length(replace(revised,anchor,'')))<>length(anchor)
 THEN RAISE EXCEPTION 'IDENTITY_POLICY_ANCHOR_DRIFT: %.%',r.table_name,r.policy_name; END IF;
 revised:=replace(revised,anchor,replacement);
 END LOOP;
 END IF;
 IF revised=original THEN RAISE EXCEPTION 'IDENTITY_POLICY_UNCHANGED'; END IF;
 EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)',r.policy_name,r.table_name,revised);
 END LOOP;
END $body$;
NOTIFY pgrst,'reload schema';
COMMIT;
