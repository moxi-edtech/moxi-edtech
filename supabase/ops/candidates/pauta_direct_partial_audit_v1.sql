-- Audit-only follow-up to installed direct-partial authority. No historical replay.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $audit$
DECLARE
  f oid := to_regprocedure('public.balcao_concluir_publicacao(uuid,uuid,uuid,uuid,boolean)');
  definition text;
  previous_acl aclitem[];
  previous_owner oid;
  old_fragment constant text := $old$jsonb_build_object('chave',p_chave,'publicado_para_alunos',final->'publicado_para_alunos')$old$;
  new_fragment constant text := $new$jsonb_build_object('chave',p_chave,'publicado_para_alunos',final->'publicado_para_alunos','motivo',op.payload->>'motivo','resultado',final)$new$;
BEGIN
  IF f IS NULL THEN RAISE EXCEPTION 'PAUTA_DIRECT_AUDIT_PREREQUISITE'; END IF;
  SELECT pg_get_functiondef(oid),proacl,proowner INTO STRICT definition,previous_acl,previous_owner FROM pg_proc WHERE oid=f;
  IF md5(definition) IS DISTINCT FROM 'ab2e24864c9c943e86d24890410f5428'
      OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '6705e5d9906d5477fc6e2c3868aaa44c'
      OR (length(definition)-length(replace(definition,old_fragment,''))) <> length(old_fragment) THEN
    RAISE EXCEPTION 'PAUTA_DIRECT_AUDIT_BASELINE_CHANGED' USING ERRCODE='40001';
  END IF;
  EXECUTE replace(definition,old_fragment,new_fragment);
  IF pg_get_functiondef(f) IS DISTINCT FROM replace(definition,old_fragment,new_fragment)
      OR (SELECT md5(prosrc) FROM pg_proc WHERE oid=f) IS DISTINCT FROM '850ac274c7ccf91be4768ea9f6fe42f7'
      OR (SELECT proacl FROM pg_proc WHERE oid=f) IS DISTINCT FROM previous_acl
      OR (SELECT proowner FROM pg_proc WHERE oid=f) IS DISTINCT FROM previous_owner THEN
    RAISE EXCEPTION 'PAUTA_DIRECT_AUDIT_DIFF_UNEXPECTED' USING ERRCODE='40001';
  END IF;
END
$audit$;
COMMIT;
