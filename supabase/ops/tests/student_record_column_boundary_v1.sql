-- Empty local PG17 only. Exercise actual candidate grants with a synthetic schema.
\set ON_ERROR_STOP on
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE public.alunos(
 id uuid,
 created_at text,
 nome text,
 responsavel text,
 telefone_responsavel text,
 status text,
 profile_id uuid,
 deleted_at text,
 deleted_by text,
 deletion_reason text,
 escola_id uuid,
 updated_at text,
 import_id text,
 telefone text,
 bi_numero text,
 data_nascimento text,
 email text,
 sexo text,
 responsavel_nome text,
 responsavel_contato text,
 tsv text,
 naturalidade text,
 numero_processo text,
 nif text,
 encarregado_nome text,
 encarregado_telefone text,
 encarregado_email text,
 nome_completo text,
 search_text text,
 acesso_liberado text,
 codigo_ativacao text,
 data_ativacao text,
 usuario_auth_id text,
 ultimo_reset_senha text,
 numero_processo_legado text,
 nome_busca text,
 provincia text,
 encarregado_relacao text,
 pai_nome text,
 mae_nome text,
 tipo_documento text,
 numero_documento text,
 endereco text,
 responsavel_financeiro_nome text,
 responsavel_financeiro_nif text,
 mesmo_que_encarregado text,
 documentos text,
 campos_extras jsonb,
 acesso_bloqueado text,
 motivo_bloqueio text,
 bloqueado_em text,
 bloqueado_por text,
 secretaria_search_tsv text,
 foto_url text,
 updated_by text
);
CREATE TABLE public.candidaturas(id uuid);
CREATE TABLE public.staging_alunos(id uuid);
CREATE TABLE public.import_migrations(id uuid);
CREATE TABLE public.profiles(user_id uuid);
CREATE TABLE public.audit_logs(user_id uuid,entity text,before jsonb,after jsonb);
CREATE OR REPLACE FUNCTION public.audit_redact_jsonb(p_entity text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  redacted jsonb := p_payload;
BEGIN
  IF redacted IS NULL THEN
    RETURN NULL;
  END IF;

  redacted := redacted
    - 'bi_numero'
    - 'nif'
    - 'email'
    - 'telefone'
    - 'telefone_responsavel'
    - 'encarregado_telefone'
    - 'responsavel_contato'
    - 'encarregado_email'
    - 'numero_processo'
    - 'numero_processo_legado'
    - 'codigo_ativacao'
    - 'usuario_auth_id'
    - 'dados_candidato';

  RETURN redacted;
END;
$function$;

CREATE TABLE public.escola_usuarios(user_id uuid);
CREATE TABLE public.professores(profile_id uuid);
CREATE OR REPLACE FUNCTION public.get_user_export_json(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
SELECT jsonb_agg(t) FROM (
  SELECT jsonb_build_object('table','profiles','rows', (SELECT jsonb_agg(row_to_json(p)) FROM public.profiles p WHERE p.user_id = p_user_id)) AS t
  UNION ALL
  SELECT jsonb_build_object('table','audit_logs','rows', (SELECT jsonb_agg(row_to_json(a)) FROM public.audit_logs a WHERE a.user_id = p_user_id))
  UNION ALL
  SELECT jsonb_build_object('table','escola_usuarios','rows', (SELECT jsonb_agg(row_to_json(e)) FROM public.escola_usuarios e WHERE e.user_id = p_user_id))
  UNION ALL
  SELECT jsonb_build_object('table','alunos','rows', (SELECT jsonb_agg(row_to_json(al)) FROM public.alunos al WHERE al.profile_id = p_user_id))
  UNION ALL
  SELECT jsonb_build_object('table','professores','rows', (SELECT jsonb_agg(row_to_json(pr)) FROM public.professores pr WHERE pr.profile_id = p_user_id))
) s;
$function$;
GRANT ALL ON FUNCTION public.get_user_export_json(uuid) TO anon,authenticated,service_role;
ALTER TABLE public.alunos ENABLE ROW LEVEL SECURITY;
CREATE POLICY same_school ON public.alunos FOR ALL TO authenticated
USING(escola_id='00000000-0000-0000-0000-000000000010') WITH CHECK(escola_id='00000000-0000-0000-0000-000000000010');
GRANT ALL ON public.alunos,public.candidaturas,public.staging_alunos,public.import_migrations TO anon,authenticated,service_role;
INSERT INTO public.alunos(id,escola_id,nome,campos_extras) VALUES
('00000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000010','Synthetic A','{"operation_key":"preserve","student_record_v1":{"encarregado_profissao":"Docente"}}'),
('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011','Synthetic B','{"operation_key":"foreign"}');
\ir ../../migration_candidates/student_record_column_boundary_v1.sql
SET ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(id) FROM public.alunos)<>1 THEN RAISE EXCEPTION 'RLS_REGRESSION'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.alunos WHERE nome='Synthetic A') THEN RAISE EXCEPTION 'NORMAL_READ_LOST'; END IF;
 UPDATE public.alunos SET nome='Updated synthetic' WHERE id='00000000-0000-0000-0000-000000000020';
 INSERT INTO public.alunos(id,escola_id,nome) VALUES('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000010','Synthetic C');
 BEGIN PERFORM campos_extras FROM public.alunos; RAISE EXCEPTION 'RAW_READ'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM to_jsonb(a) FROM public.alunos a; RAISE EXCEPTION 'WHOLE_ROW_READ'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN UPDATE public.alunos SET campos_extras='{}'; RAISE EXCEPTION 'RAW_UPDATE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO public.alunos(id,campos_extras) VALUES(gen_random_uuid(),'{}'); RAISE EXCEPTION 'RAW_INSERT'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN TRUNCATE public.alunos; RAISE EXCEPTION 'TRUNCATE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.get_user_export_json(gen_random_uuid()); RAISE EXCEPTION 'RAW_EXPORT'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT campos_extras FROM public.alunos WHERE id='00000000-0000-0000-0000-000000000020') IS DISTINCT FROM '{"operation_key":"preserve","student_record_v1":{"encarregado_profissao":"Docente"}}'::jsonb THEN RAISE EXCEPTION 'LEGACY_MUTATED'; END IF;
 IF NOT has_column_privilege('service_role','public.alunos','campos_extras','SELECT') OR NOT has_function_privilege('service_role','public.get_user_export_json(uuid)','EXECUTE') THEN RAISE EXCEPTION 'SERVICE_CONTRACT_LOST'; END IF;
END $$;
DO $$ DECLARE r jsonb; BEGIN
 r:=public.audit_redact_jsonb('alunos','{"nome":"Synthetic","email":"hidden","campos_extras":{"operation_key":"preserve","student_record_v1":{"encarregado_profissao":"PRIVATE_SENTINEL"}}}');
 IF r::text LIKE '%PRIVATE_SENTINEL%' OR (r->'campos_extras') ? 'student_record_v1' OR r?'email'
 OR r#>>'{campos_extras,operation_key}' IS DISTINCT FROM 'preserve' OR r->>'nome' IS DISTINCT FROM 'Synthetic'
 THEN RAISE EXCEPTION 'AUDIT_PRIVATE_NAMESPACE_EXPOSED_OR_LEGACY_LOST'; END IF;
 IF public.audit_redact_jsonb('alunos',NULL) IS NOT NULL THEN RAISE EXCEPTION 'AUDIT_NULL_REGRESSION'; END IF;
 IF public.audit_redact_jsonb('alunos','{"campos_extras":null}') IS DISTINCT FROM '{"campos_extras":null}'::jsonb THEN RAISE EXCEPTION 'AUDIT_NULL_EXTRAS_REGRESSION'; END IF;
 IF public.audit_redact_jsonb('other','{"campos_extras":{"student_record_v1":"legacy"}}') IS DISTINCT FROM '{"campos_extras":{"student_record_v1":"legacy"}}'::jsonb THEN RAISE EXCEPTION 'AUDIT_UNRELATED_ENTITY_CHANGED'; END IF;
END $$;
SELECT 'STUDENT_COLUMN_BOUNDARY_FIXTURE_PASSED';
