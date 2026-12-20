-- Candidate only. Coordinate with the protected dossier, staging and metadata
-- candidates and the web release. Keep existing RLS and do not expose future columns.
BEGIN;
DO $boundary$
DECLARE allowed constant text[] := ARRAY['id','created_at','nome','responsavel','telefone_responsavel','status','profile_id','deleted_at','deleted_by','deletion_reason','escola_id','updated_at','import_id','telefone','bi_numero','data_nascimento','email','sexo','responsavel_nome','responsavel_contato','tsv','naturalidade','numero_processo','nif','encarregado_nome','encarregado_telefone','encarregado_email','nome_completo','search_text','acesso_liberado','codigo_ativacao','data_ativacao','usuario_auth_id','ultimo_reset_senha','numero_processo_legado','nome_busca','provincia','encarregado_relacao','pai_nome','mae_nome','tipo_documento','numero_documento','endereco','responsavel_financeiro_nome','responsavel_financeiro_nif','mesmo_que_encarregado','documentos','acesso_bloqueado','motivo_bloqueio','bloqueado_em','bloqueado_por','secretaria_search_tsv','foto_url','updated_by'];
 actual text[]; col_list text; role_name text; privilege_name text; had_table boolean;
BEGIN
 SELECT array_agg(attname::text ORDER BY attname) INTO actual FROM pg_attribute
 WHERE attrelid='public.alunos'::regclass AND attnum>0 AND NOT attisdropped;
 IF actual IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(allowed||ARRAY['campos_extras']) x)
 THEN RAISE EXCEPTION 'STUDENT_COLUMN_BASELINE_CHANGED' USING ERRCODE='42501'; END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.alunos'::regclass)
 THEN RAISE EXCEPTION 'STUDENT_RLS_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT string_agg(quote_ident(x),', ' ORDER BY x) INTO col_list FROM unnest(allowed) x;
 -- The installed ACL has direct table grants, no column grants. Refuse to
 -- reinterpret inherited/individual grants without an explicit review.
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='public.alunos'::regclass AND attacl IS NOT NULL)
 THEN RAISE EXCEPTION 'STUDENT_COLUMN_ACL_CHANGED' USING ERRCODE='42501'; END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
  FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE'] LOOP
   had_table := has_table_privilege(role_name,'public.alunos',privilege_name);
   EXECUTE format('REVOKE %s ON public.alunos FROM %I',privilege_name,role_name);
   IF had_table THEN
    EXECUTE format('GRANT %s (%s) ON public.alunos TO %I',privilege_name,col_list,role_name);
   END IF;
  END LOOP;
 END LOOP;
 REVOKE SELECT,INSERT,UPDATE ON public.alunos FROM PUBLIC;
 REVOKE SELECT(campos_extras),INSERT(campos_extras),UPDATE(campos_extras) ON public.alunos FROM PUBLIC,anon,authenticated;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
  FOREACH privilege_name IN ARRAY ARRAY['SELECT','INSERT','UPDATE'] LOOP
   IF has_column_privilege(role_name,'public.alunos','campos_extras',privilege_name)
   THEN RAISE EXCEPTION 'STUDENT_COLUMN_BOUNDARY_FAILED' USING ERRCODE='42501'; END IF;
  END LOOP;
 END LOOP;
END $boundary$;
-- RLS cannot protect TRUNCATE. Keep the service and owner grants.
REVOKE TRUNCATE ON public.alunos,public.candidaturas,public.staging_alunos,public.import_migrations FROM PUBLIC,anon,authenticated;
-- The only repository caller discarded its result (no backup persisted).
-- Keep the existing export for trusted backend use, not Data API clients.
DO $$ BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.get_user_export_json(uuid)')) IS DISTINCT FROM '7108962595d9885340c5eb18f257d1ae'
 THEN RAISE EXCEPTION 'STUDENT_EXPORT_BASELINE_CHANGED' USING ERRCODE='42501'; END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.get_user_export_json(uuid) FROM PUBLIC,anon,authenticated;
DO $$ DECLARE r text; t text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
  FOREACH t IN ARRAY ARRAY['public.alunos','public.candidaturas','public.staging_alunos','public.import_migrations'] LOOP
   IF has_table_privilege(r,t,'TRUNCATE') THEN RAISE EXCEPTION 'STUDENT_TRUNCATE_BOUNDARY_FAILED' USING ERRCODE='42501'; END IF;
  END LOOP;
  IF has_function_privilege(r,'public.get_user_export_json(uuid)','EXECUTE') THEN RAISE EXCEPTION 'STUDENT_EXPORT_BOUNDARY_FAILED' USING ERRCODE='42501'; END IF;
 END LOOP;
END $$;
-- The same-school audit reader must not bypass the private column boundary.
-- Preserve the existing audit event and legacy redaction; remove only the new
-- supplementary namespace from before/after snapshots before persistence.
DO $audit_boundary$
DECLARE ddl text;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('public.audit_redact_jsonb(text,jsonb)')) IS DISTINCT FROM '6d06416e6a82b4a1eb96b85d0a9ba8da'
 THEN RAISE EXCEPTION 'STUDENT_AUDIT_REDACTION_BASELINE_CHANGED' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM public.audit_logs
  WHERE entity='alunos' AND ((before->'campos_extras') ? 'student_record_v1' OR (after->'campos_extras') ? 'student_record_v1'))
 THEN RAISE EXCEPTION 'STUDENT_PRIVATE_AUDIT_HISTORY_REVIEW_REQUIRED' USING ERRCODE='42501'; END IF;
 SELECT pg_get_functiondef('public.audit_redact_jsonb(text,jsonb)'::regprocedure) INTO ddl;
 IF strpos(ddl,'  RETURN redacted;')=0 THEN RAISE EXCEPTION 'STUDENT_AUDIT_REDACTION_ANCHOR_MISSING'; END IF;
 EXECUTE replace(ddl,'  RETURN redacted;',$redact$  IF p_entity='alunos' AND jsonb_typeof(redacted->'campos_extras')='object' THEN
    redacted := redacted #- '{campos_extras,student_record_v1}';
  END IF;
  RETURN redacted;$redact$);
END $audit_boundary$;
COMMIT;
