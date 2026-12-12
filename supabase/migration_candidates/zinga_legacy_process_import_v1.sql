-- Zinga data continuity: patch the deployed canonical importer, not historical migrations.
-- Apply incrementally after the existing student-record/partial-import candidates.
BEGIN;
DO $patch$
DECLARE
  target constant regprocedure := 'public.importar_alunos_v4(uuid,uuid,text,date)'::regprocedure;
  baseline constant text := 'fedb83bd486815da01c10108b4f290aa';
  d text;
  original_acl aclitem[];
  original_owner oid;
  old_fragment text;
  new_fragment text;
BEGIN
  SELECT pg_get_functiondef(oid),proacl,proowner INTO STRICT d,original_acl,original_owner FROM pg_proc WHERE oid=target;
  IF md5(d)<>baseline THEN RAISE EXCEPTION 'ZINGA_IMPORT_BASELINE_DRIFT'; END IF;
  d := replace(d, '  v_aluno_id uuid;', $fragment$  v_aluno_id uuid;
  v_zinga_process text;
  v_zinga_legacy text;
  v_zinga_raw text;
  v_zinga_login text;
  v_zinga_user uuid;$fragment$);
  old_fragment := $fragment$count(*) OVER (PARTITION BY upper(coalesce(nullif(btrim(sa.numero_processo),''),nullif(btrim(sa.raw_data->>'NUMERO_PROCESSO'),'')))) AS process_matches$fragment$;
  new_fragment := $fragment$count(*) OVER (PARTITION BY CASE
        WHEN p_escola_id='28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid
          AND coalesce(nullif(btrim(sa.numero_processo),''),nullif(btrim(sa.raw_data->>'NUMERO_PROCESSO'),'')) ~ '^[0-9]{1,6}$'
        THEN lpad(coalesce(nullif(btrim(sa.numero_processo),''),nullif(btrim(sa.raw_data->>'NUMERO_PROCESSO'),'')),6,'0')
        ELSE upper(coalesce(nullif(btrim(sa.numero_processo),''),nullif(btrim(sa.raw_data->>'NUMERO_PROCESSO'),'')))
      END) AS process_matches$fragment$;
  IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'ZINGA_IMPORT_WINDOW_DRIFT'; END IF;
  d := replace(d,old_fragment,new_fragment);
  old_fragment := $fragment$      if v_aluno_id is null then
        insert into public.alunos ($fragment$;
  new_fragment := $fragment$      v_zinga_process := NULL;
      -- Only the reconciled Zinga tenant uses its source process as the official number.
      -- No change to the identity resolver, row subtransaction, or other tenants.
      IF p_escola_id='28fd197c-06f7-47a0-a15d-b3a14073697e'::uuid THEN
        v_zinga_legacy := coalesce(nullif(btrim(r.numero_processo),''),nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'),''));
        v_zinga_raw := nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'),'');
        IF v_zinga_legacy IS NULL OR v_zinga_legacy !~ '^[0-9]{1,6}$' OR v_zinga_legacy ~ '^0+$'
           OR (v_zinga_raw IS NOT NULL AND (v_zinga_raw !~ '^[0-9]{1,6}$' OR lpad(v_zinga_raw,6,'0')<>lpad(v_zinga_legacy,6,'0')))
        THEN RAISE EXCEPTION 'IMPORT_INVALID_LEGACY_PROCESS' USING ERRCODE='23514'; END IF;
        IF r.process_matches>1 THEN RAISE EXCEPTION 'IMPORT_DUPLICATE_PROCESS' USING ERRCODE='23514'; END IF;
        v_zinga_process := lpad(v_zinga_legacy,6,'0');
        -- Same transaction lock as trg_auto_numero_processo; the identity fence is already held.
        PERFORM pg_advisory_xact_lock(hashtext(p_escola_id::text));
        IF EXISTS(SELECT 1 FROM public.alunos a WHERE a.escola_id=p_escola_id AND a.id IS DISTINCT FROM v_aluno_id
            AND (a.numero_processo=v_zinga_process OR
                (a.numero_processo_legado ~ '^[0-9]{1,6}$' AND lpad(a.numero_processo_legado,6,'0')=v_zinga_process)))
        THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
        v_zinga_user := NULL;
        IF v_aluno_id IS NOT NULL THEN
          -- Never rename an existing dossier or its account via import.
          SELECT coalesce(a.usuario_auth_id,a.profile_id) INTO v_zinga_user
          FROM public.alunos a WHERE a.id=v_aluno_id AND a.escola_id=p_escola_id
            AND a.numero_processo=v_zinga_process
            AND (a.numero_processo_legado IS NULL OR
                (a.numero_processo_legado ~ '^[0-9]{1,6}$' AND lpad(a.numero_processo_legado,6,'0')=v_zinga_process))
            AND (a.usuario_auth_id IS NULL OR a.profile_id IS NULL OR a.usuario_auth_id=a.profile_id)
          FOR UPDATE;
          IF NOT FOUND THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
        END IF;
        v_zinga_login := public.build_numero_login(p_escola_id,v_zinga_process);
        IF EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id IS DISTINCT FROM v_zinga_user AND
            (regexp_replace(upper(p.numero_processo_login),'[^A-Z0-9]','','g')=v_zinga_login
             OR lower(p.email)=lower(v_zinga_login||'@klasse.ao') OR lower(p.email_auth)=lower(v_zinga_login||'@klasse.ao')))
           OR EXISTS(SELECT 1 FROM auth.users u WHERE u.id IS DISTINCT FROM v_zinga_user AND lower(u.email)=lower(v_zinga_login||'@klasse.ao'))
           OR (v_zinga_user IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.user_id=v_zinga_user AND p.escola_id=p_escola_id AND p.role::text='aluno' AND p.numero_processo_login=v_zinga_login))
        THEN RAISE EXCEPTION 'STUDENT_IDENTITY_CONFLICT' USING ERRCODE='P0001'; END IF;
      END IF;

      if v_aluno_id is null then
        insert into public.alunos ($fragment$;
  IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'ZINGA_IMPORT_INSERT_DRIFT'; END IF;
  d := replace(d,old_fragment,new_fragment);
  old_fragment := $fragment$          numero_processo_legado,
          naturalidade,$fragment$;
  IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'ZINGA_IMPORT_COLUMNS_DRIFT'; END IF;
  d := replace(d,old_fragment,$fragment$          numero_processo_legado, numero_processo,
          naturalidade,$fragment$);
  old_fragment := $fragment$          coalesce(nullif(btrim(r.numero_processo), ''), nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'), '')),
          nullif(btrim(r.raw_data->>'naturalidade'),''),
$fragment$;
  IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'ZINGA_IMPORT_VALUES_DRIFT'; END IF;
  d := replace(d,old_fragment,$fragment$          coalesce(nullif(btrim(r.numero_processo), ''), nullif(btrim(r.raw_data->>'NUMERO_PROCESSO'), '')),
          v_zinga_process,
          nullif(btrim(r.raw_data->>'naturalidade'),''),
$fragment$);
  old_fragment := $fragment$          WHEN 'IMPORT_DUPLICATE_PROCESS' THEN$fragment$;
  IF strpos(d,old_fragment)=0 THEN RAISE EXCEPTION 'ZINGA_IMPORT_ERRORS_DRIFT'; END IF;
  d := replace(d,old_fragment,$fragment$          WHEN 'IMPORT_INVALID_LEGACY_PROCESS' THEN v_error_column:='NUMERO_PROCESSO'; v_error_message:='Informe um número de processo legado válido (1 a 6 dígitos, maior que zero).';
          WHEN 'IMPORT_DUPLICATE_PROCESS' THEN$fragment$);
  EXECUTE d;
  IF EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND (proacl IS DISTINCT FROM original_acl OR proowner IS DISTINCT FROM original_owner))
     OR has_function_privilege('anon',target,'EXECUTE')
     OR has_function_privilege('authenticated',target,'EXECUTE')
     OR NOT has_function_privilege('service_role',target,'EXECUTE')
  THEN RAISE EXCEPTION 'ZINGA_IMPORT_ACL_DRIFT'; END IF;
END $patch$;
COMMIT;
