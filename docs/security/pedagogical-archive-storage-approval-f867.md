# Arquivo académico — extensão de leitura de Storage proposta

run_id: f8670000-0000-4000-8000-000000000001
Base: aa68e1005a66d7b7751e4d581db588250b840113.
Estado: aprovado pela mensagem APPROVE f8670000-0000-4000-8000-000000000001; ainda não aplicado nem executado em fixture.

A fronteira aprovada a867/d667 admite artefactos associados aos jobs pedagógicos verificados. O percurso canónico do Arquivo também abre pautas antigas publicadas fora desses jobs. A API legada usa createSignedUrl, operação que a fronteira pedagógica recusa deliberadamente. A integração deverá utilizar download autenticado, nunca conceder assinatura de URLs.

O diff abaixo altera duas políticas SELECT de storage.objects. Acrescenta apenas pautas publicadas de ano anterior, caminho da escola/turma/período, hash, âmbito institucional e polo válidos. Não abre ZIPs legados, metadados pessoais, escrita, buckets públicos ou outras escolas. Mantém os perfis legados e as fences de PII e DML.

Os fingerprints da fronteira anterior foram obtidos executando exclusivamente as fixtures/candidatos já aprovados de a867/d667 no PG17 descartável; não foram deduzidos por nomes de políticas. A instalação recusa deriva e depende dos incrementos anteriores. Os testes de Storage com JWT real e negação de assinatura/uploads continuam obrigatórios após aprovação.

## Diff exacto

```diff
+-- PROPOSED ONLY: APPROVE f8670000-0000-4000-8000-000000000001.
+-- Requires the already-approved a867/d667 Storage boundary; no historical replay.
+BEGIN;
+SET LOCAL lock_timeout='5s';
+SET LOCAL search_path='';
+DO $preflight$ BEGIN
+ IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true
+ OR (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=to_regprocedure('klasse_private.pedagogical_read_boundary_ready()')) IS DISTINCT FROM 'cee7c8dfc92c1698708e78af0bbec186'
+ OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='pedagogical_artifact_read_fence'
+   AND NOT polpermissive AND polcmd='r' AND md5(pg_get_expr(polqual,polrelid))='364ab65436cb4d207437f7a8d7ae4d9e')
+ OR NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='storage.objects'::regclass AND polname='pedagogical_artifact_scoped_read'
+   AND polpermissive AND polcmd='r' AND md5(pg_get_expr(polqual,polrelid))='114cddda22c8b1d94f36c9053ca4e0ae')
+ OR to_regprocedure('klasse_private.pedagogical_archive_storage_scope(text,text)') IS NOT NULL
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_STORAGE_BASELINE_CHANGED'; END IF;
+END $preflight$;
+
+CREATE FUNCTION klasse_private.pedagogical_archive_storage_scope(p_bucket text,p_name text)
+RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $archive$
+ SELECT coalesce(p_bucket='pautas_oficiais_fechadas'
+ AND p_name IS NOT NULL AND split_part(p_name,'/',1)=public.current_tenant_escola_id()::text
+ AND klasse_private.has_academic_capability(public.current_tenant_escola_id(),'documents.academic.read')
+ AND EXISTS(
+   SELECT 1 FROM public.pautas_oficiais p
+   JOIN public.periodos_letivos period ON period.id=p.periodo_letivo_id AND period.escola_id=p.escola_id
+   JOIN public.anos_letivos y ON y.id=period.ano_letivo_id AND y.escola_id=p.escola_id
+   JOIN public.turmas t ON t.id=p.turma_id AND t.escola_id=p.escola_id AND t.session_id=y.id
+   WHERE p.escola_id=public.current_tenant_escola_id() AND p.pdf_path=p_name AND p.status='SUCCESS'
+    AND p.tipo IN ('trimestral','anual') AND p.hash ~ '^[0-9a-f]{64}$'
+    AND y.ativo IS FALSE AND y.data_inicio<=(clock_timestamp() AT TIME ZONE 'Africa/Luanda')::date
+    AND p_name LIKE p.escola_id::text||'/'||p.turma_id::text||'/'||p.periodo_letivo_id::text||'/%'
+    AND klasse_private.pedagogical_document_turma_scope(p.escola_id,y.id,p.turma_id,'documents.academic.read',false)
+ ),false)
+$archive$;
+REVOKE ALL ON FUNCTION klasse_private.pedagogical_archive_storage_scope(text,text) FROM PUBLIC, anon, service_role;
+GRANT EXECUTE ON FUNCTION klasse_private.pedagogical_archive_storage_scope(text,text) TO authenticated;
+
+ALTER POLICY pedagogical_artifact_read_fence ON storage.objects
+ USING(bucket_id NOT IN ('pautas_zip','pautas_oficiais_fechadas')
+ OR NOT klasse_private.is_pedagogical_principal()
+ OR (storage.allow_any_operation(ARRAY['object.get_authenticated','object.get_authenticated_info']::text[])
+     AND (klasse_private.pedagogical_document_storage_scope(bucket_id,name)
+       OR klasse_private.pedagogical_archive_storage_scope(bucket_id,name))));
+ALTER POLICY pedagogical_artifact_scoped_read ON storage.objects
+ USING(klasse_private.is_pedagogical_principal() AND
+   (klasse_private.pedagogical_document_storage_scope(bucket_id,name)
+     OR klasse_private.pedagogical_archive_storage_scope(bucket_id,name)));
+
+-- Pin only these exact new expressions and the new helper. Existing raw-PII,
+-- INSERT/UPDATE/DELETE fences, operation checks and existing helper pins remain.
+DO $attest$
+DECLARE def text; policy_row record; old_hash text; new_hash text;
+BEGIN
+ SELECT pg_get_functiondef('klasse_private.pedagogical_read_boundary_ready()'::regprocedure) INTO def;
+ PERFORM set_config('search_path','',true);
+ FOR policy_row IN SELECT * FROM (VALUES
+   ('pedagogical_artifact_read_fence','364ab65436cb4d207437f7a8d7ae4d9e'),
+   ('pedagogical_artifact_scoped_read','114cddda22c8b1d94f36c9053ca4e0ae')) x(policy,old_fingerprint)
+ LOOP
+  old_hash:=policy_row.old_fingerprint;
+  IF (length(def)-length(replace(def,old_hash,'')))/length(old_hash)<>1
+   THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_ATTESTATION_CHANGED'; END IF;
+  SELECT md5(pg_get_expr(polqual,polrelid)) INTO new_hash FROM pg_policy
+   WHERE polrelid='storage.objects'::regclass AND polname=policy_row.policy;
+  def:=replace(def,old_hash,new_hash);
+ END LOOP;
+ IF (length(def)-length(replace(def,'AND NOT EXISTS(SELECT 1 FROM storage.buckets','')))/length('AND NOT EXISTS(SELECT 1 FROM storage.buckets')<>1
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_ATTESTATION_CHANGED'; END IF;
+ def:=replace(def,'AND NOT EXISTS(SELECT 1 FROM storage.buckets',
+   format('AND (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid=%L::regprocedure)=%L AND NOT EXISTS(SELECT 1 FROM storage.buckets',
+     'klasse_private.pedagogical_archive_storage_scope(text,text)',
+     (SELECT md5(btrim(prosrc)) FROM pg_proc WHERE oid='klasse_private.pedagogical_archive_storage_scope(text,text)'::regprocedure)));
+ EXECUTE def;
+ IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true
+ THEN RAISE EXCEPTION 'PEDAGOGICAL_ARCHIVE_ATTESTATION_FAILED'; END IF;
+END $attest$;
+NOTIFY pgrst,'reload schema';
+COMMIT;
+
```

## Risco e recuperação

Um predicado incorrecto pode permitir descarga fora do âmbito. A instalação é transaccional, valida fingerprints e a atestação final, sem activar flags. O rollback aprovado deverá repor os dois predicados e a atestação anteriores; não executar DROP nem alterar dados reais.

## Aprovação exigida

AGENTS.md, Agent 3: “Alteração de política RLS | Impacto de segurança” exige PENDING_APPROVAL com o diff e APPROVE antes da execução. Esta extensão de arquivo não está coberta pela aprovação a867 dos jobs.

Aprovação recebida: `APPROVE: f8670000-0000-4000-8000-000000000001`.
