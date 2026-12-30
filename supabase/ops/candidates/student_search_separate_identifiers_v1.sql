-- Exact numeric lookup: school number first, internal fallback, explicit links preserved.
-- No table/index rebuild, data rewrite or ACL change.
-- Apply only to the verified #842 definitions, before the compatible UI change.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $student_process$
DECLARE
  specs constant jsonb := $specs$[
  {
    "sig": "public.search_alunos_global(uuid,text,integer)",
    "digest": "d83fe275b46e36ce82a4a10f63696ec5",
    "edits": [
      {
        "from": "  v_query text := coalesce(trim(p_query), '');",
        "to": "  v_query text := coalesce(trim(p_query), '');\n  v_id_mode text := CASE WHEN v_query ~* '^klasse[[:space:]]*:' THEN 'klasse' WHEN (v_query ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_query ~ '[0-9]') THEN 'escola' ELSE 'texto' END;\n  v_identificador text := btrim(regexp_replace(v_query, '^klasse[[:space:]]*:', '', 'i'));"
      },
      {
        "from": "      AND (\n        (v_tsquery IS NOT NULL",
        "to": "      AND (((v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') AND ((v_id_mode='escola' AND (a.numero_processo_legado IN (v_identificador,upper(v_identificador)) OR (a.numero_processo IN (v_identificador,upper(v_identificador)) AND NOT EXISTS (\n          SELECT 1 FROM public.alunos official\n          WHERE official.escola_id=p_escola_id AND official.deleted_at IS NULL\n            AND official.numero_processo_legado IN (v_identificador,upper(v_identificador)))))) OR (v_id_mode='klasse' AND a.numero_processo IN (v_identificador,upper(v_identificador))))) OR (v_id_mode='texto' AND (\n        (v_tsquery IS NOT NULL"
      },
      {
        "from": "        OR similarity(coalesce(a.bi_numero, ''), v_query) > 0.25\n      )",
        "to": "        OR similarity(coalesce(a.bi_numero, ''), v_query) > 0.25\n      )))"
      },
      {
        "from": "  v_query := replace(v_query, '''', ' ');",
        "to": "  IF v_id_mode='klasse' AND NOT (v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') THEN RETURN; END IF;\n  v_query := replace(v_query, '''', ' ');"
      },
      {
        "from": "      coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) AS processo,",
        "to": "      CASE WHEN v_id_mode='klasse' OR (v_id_mode='escola' AND a.numero_processo IN (v_identificador,upper(v_identificador)) AND NOT coalesce(a.numero_processo_legado IN (v_identificador,upper(v_identificador)),false)) THEN a.numero_processo ELSE coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) END AS processo,"
      }
    ]
  },
  {
    "sig": "public.secretaria_list_alunos_kf2(uuid,text,text,integer,integer,integer,timestamp with time zone,uuid)",
    "digest": "3fadf2300def030788174688992ba8d5",
    "edits": [
      {
        "from": "    pr.*,\n    CASE\n      WHEN pr.q IS NULL OR pr.q_clean = '' THEN NULL::tsquery",
        "to": "    pr.*,\n    CASE WHEN pr.q ~* '^klasse[[:space:]]*:' THEN 'klasse' WHEN (pr.q ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND pr.q ~ '[0-9]') THEN 'escola' ELSE 'texto' END AS modo,\n    btrim(regexp_replace(pr.q, '^klasse[[:space:]]*:', '', 'i')) AS identificador,\n    CASE\n      WHEN pr.q IS NULL OR pr.q_clean = '' OR CASE WHEN pr.q ~* '^klasse[[:space:]]*:' THEN 'klasse' WHEN (pr.q ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND pr.q ~ '[0-9]') THEN 'escola' ELSE 'texto' END <> 'texto' THEN NULL::tsquery"
      },
      {
        "from": "  WHERE pr.q_tsquery IS NULL OR a.secretaria_search_tsv @@ pr.q_tsquery\n     OR a.numero_processo_legado IN (pr.q, upper(pr.q))",
        "to": "  WHERE (pr.modo='texto' AND (pr.q_tsquery IS NULL OR a.secretaria_search_tsv @@ pr.q_tsquery))\n     OR ((pr.identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND pr.identificador ~ '[0-9]') AND ((pr.modo='escola' AND (a.numero_processo_legado IN (pr.identificador,upper(pr.identificador)) OR a.numero_processo IN (pr.identificador,upper(pr.identificador)))) OR (pr.modo='klasse' AND a.numero_processo IN (pr.identificador,upper(pr.identificador)))))"
      },
      {
        "from": "    AND (pr.q_tsquery IS NULL OR c.secretaria_search_tsv @@ pr.q_tsquery)",
        "to": "    AND pr.modo='texto'\n    AND (pr.q_tsquery IS NULL OR c.secretaria_search_tsv @@ pr.q_tsquery)"
      },
      {
        "from": "    coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) AS numero_processo,",
        "to": "    CASE WHEN pr.modo='klasse' OR (pr.modo='escola' AND a.numero_processo IN (pr.identificador,upper(pr.identificador)) AND NOT coalesce(a.numero_processo_legado IN (pr.identificador,upper(pr.identificador)),false)) THEN a.numero_processo ELSE coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) END AS numero_processo,"
      },
      {
        "from": "  FROM alunos_status\n  UNION ALL",
        "to": "  FROM alunos_status\n  WHERE (SELECT modo FROM query_params)<>'escola'\n     OR match_escola=(SELECT max(match_escola) FROM alunos_status)\n  UNION ALL"
      }
    ]
  },
  {
    "sig": "public.search_alunos_global_min(uuid,text,integer)",
    "digest": "4ed9ed56532dc49d5857437ba9d3f7d7",
    "edits": [
      {
        "from": "  v_query text := coalesce(trim(p_query), '');",
        "to": "  v_query text := coalesce(trim(p_query), '');\n  v_id_mode text := CASE WHEN v_query ~* '^klasse[[:space:]]*:' THEN 'klasse' WHEN (v_query ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_query ~ '[0-9]') THEN 'escola' ELSE 'texto' END;\n  v_identificador text := btrim(regexp_replace(v_query, '^klasse[[:space:]]*:', '', 'i'));"
      },
      {
        "from": "      AND (\n        (v_tsquery IS NOT NULL",
        "to": "      AND (((v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') AND ((v_id_mode='escola' AND (a.numero_processo_legado IN (v_identificador,upper(v_identificador)) OR (a.numero_processo IN (v_identificador,upper(v_identificador)) AND NOT EXISTS (\n          SELECT 1 FROM public.alunos official\n          WHERE official.escola_id=p_escola_id AND official.deleted_at IS NULL\n            AND official.numero_processo_legado IN (v_identificador,upper(v_identificador)))))) OR (v_id_mode='klasse' AND a.numero_processo IN (v_identificador,upper(v_identificador))))) OR (v_id_mode='texto' AND (\n        (v_tsquery IS NOT NULL"
      },
      {
        "from": "        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25\n      )",
        "to": "        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25\n      )))"
      },
      {
        "from": "  v_query := replace(v_query, '''', ' ');",
        "to": "  IF v_id_mode='klasse' AND NOT (v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') THEN RETURN; END IF;\n  v_query := replace(v_query, '''', ' ');"
      }
    ]
  },
  {
    "sig": "public.search_alunos_global_min(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)",
    "digest": "120af0a6546dc739429924cac62dbd4a",
    "edits": [
      {
        "from": "  v_query text := coalesce(trim(p_query), '');",
        "to": "  v_query text := coalesce(trim(p_query), '');\n  v_id_mode text := CASE WHEN v_query ~* '^klasse[[:space:]]*:' THEN 'klasse' WHEN (v_query ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_query ~ '[0-9]') THEN 'escola' ELSE 'texto' END;\n  v_identificador text := btrim(regexp_replace(v_query, '^klasse[[:space:]]*:', '', 'i'));"
      },
      {
        "from": "      AND (\n        (v_tsquery IS NOT NULL",
        "to": "      AND (((v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') AND ((v_id_mode='escola' AND (a.numero_processo_legado IN (v_identificador,upper(v_identificador)) OR (a.numero_processo IN (v_identificador,upper(v_identificador)) AND NOT EXISTS (\n          SELECT 1 FROM public.alunos official\n          WHERE official.escola_id=p_escola_id AND official.deleted_at IS NULL\n            AND official.numero_processo_legado IN (v_identificador,upper(v_identificador)))))) OR (v_id_mode='klasse' AND a.numero_processo IN (v_identificador,upper(v_identificador))))) OR (v_id_mode='texto' AND (\n        (v_tsquery IS NOT NULL"
      },
      {
        "from": "        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25\n      )",
        "to": "        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25\n      )))"
      },
      {
        "from": "  v_query := replace(v_query, '''', ' ');",
        "to": "  IF v_id_mode='klasse' AND NOT (v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') THEN RETURN; END IF;\n  v_query := replace(v_query, '''', ' ');"
      }
    ]
  },
  {
    "sig": "klasse_private.pedagogical_academic_search(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)",
    "digest": "df8765fc4e18aec703ffa540c0abeacd",
    "edits": [
      {
        "from": "DECLARE v_query text; v_cursor boolean; v_limit integer;",
        "to": "DECLARE v_query text; v_cursor boolean; v_limit integer;\n  v_raw text := coalesce(btrim(p_query),'');\n  v_id_mode text := CASE WHEN v_raw ~* '^klasse[[:space:]]*:' THEN 'klasse' WHEN (v_raw ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_raw ~ '[0-9]') THEN 'escola' ELSE 'texto' END;\n  v_identificador text := btrim(regexp_replace(v_raw, '^klasse[[:space:]]*:', '', 'i'));"
      },
      {
        "from": "   AND strpos(public.normalize_search_text(a.nome_completo,a.nome,a.numero_processo,a.numero_processo_legado),v_query)>0",
        "to": "   AND ((v_id_mode='texto' AND strpos(public.normalize_search_text(a.nome_completo,a.nome,a.numero_processo,a.numero_processo_legado),v_query)>0)\n        OR ((v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') AND ((v_id_mode='escola' AND (a.numero_processo_legado IN (v_identificador,upper(v_identificador)) OR a.numero_processo IN (v_identificador,upper(v_identificador)))) OR (v_id_mode='klasse' AND a.numero_processo IN (v_identificador,upper(v_identificador))))))"
      },
      {
        "from": "   coalesce(a.updated_at,a.created_at) AS updated_at,a.created_at",
        "to": "   coalesce(a.updated_at,a.created_at) AS updated_at,a.created_at,\n   CASE WHEN v_id_mode='escola' AND a.numero_processo_legado IN (v_identificador,upper(v_identificador)) THEN 1 ELSE 0 END AS match_escola"
      },
      {
        "from": " WHERE NOT v_cursor OR (r.score,r.updated_at,r.created_at,r.id)<(p_score,p_updated,p_created,p_id)",
        "to": " WHERE (v_id_mode<>'escola' OR r.match_escola=(SELECT max(x.match_escola) FROM ranked x))\n   AND (NOT v_cursor OR (r.score,r.updated_at,r.created_at,r.id)<(p_score,p_updated,p_created,p_id))"
      }
    ]
  },
  {
    "sig": "public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb)",
    "digest": "ea404c54533b393a873a6665cf4b51a0",
    "edits": [
      {
        "from": " v_q text; v_status text; v_enrolment_status text; v_turno text; v_order text;",
        "to": " v_q text; v_status text; v_enrolment_status text; v_turno text; v_order text;\n v_raw text := coalesce(btrim(p_filters->>'q'),'');\n  v_id_mode text := CASE WHEN v_raw ~* '^klasse[[:space:]]*:' THEN 'klasse' WHEN (v_raw ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_raw ~ '[0-9]') THEN 'escola' ELSE 'texto' END;\n  v_identificador text := btrim(regexp_replace(v_raw, '^klasse[[:space:]]*:', '', 'i'));"
      },
      {
        "from": "    AND (coalesce(v_q,'')='' OR strpos(public.normalize_search_text(a.nome,a.nome_completo,a.numero_processo,a.numero_processo_legado),v_q)>0)",
        "to": "    AND ((v_id_mode='texto' AND (coalesce(v_q,'')='' OR strpos(public.normalize_search_text(a.nome,a.nome_completo,a.numero_processo,a.numero_processo_legado),v_q)>0))\n         OR ((v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') AND ((v_id_mode='escola' AND (a.numero_processo_legado IN (v_identificador,upper(v_identificador)) OR a.numero_processo IN (v_identificador,upper(v_identificador)))) OR (v_id_mode='klasse' AND a.numero_processo IN (v_identificador,upper(v_identificador))))))"
      },
      {
        "from": "  SELECT a.id,a.nome,coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) AS numero_processo,a.status,a.created_at,",
        "to": "  SELECT a.id,a.nome,CASE WHEN v_id_mode='klasse' OR (v_id_mode='escola' AND a.numero_processo IN (v_identificador,upper(v_identificador)) AND NOT coalesce(a.numero_processo_legado IN (v_identificador,upper(v_identificador)),false)) THEN a.numero_processo ELSE coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) END AS numero_processo,a.status,a.created_at,"
      },
      {
        "from": " WITH page_rows AS (",
        "to": " WITH eligible_rows AS ("
      },
      {
        "from": "   public.normalize_search_text(a.nome) AS sort_name",
        "to": "   public.normalize_search_text(a.nome) AS sort_name,\n   CASE WHEN v_id_mode='escola' AND a.numero_processo_legado IN (v_identificador,upper(v_identificador)) THEN 1 ELSE 0 END AS match_escola"
      },
      {
        "from": "    AND (v_cursor IS NULL OR (a.created_at,a.id)<(v_cursor,v_cursor_id))\n  ORDER BY CASE WHEN v_order='nome_asc' THEN public.normalize_search_text(a.nome) END ASC NULLS LAST,",
        "to": " ), page_rows AS (\n  SELECT a.* FROM eligible_rows a\n  WHERE (v_id_mode<>'escola' OR a.match_escola=(SELECT max(e.match_escola) FROM eligible_rows e))\n    AND (v_cursor IS NULL OR (a.created_at,a.id)<(v_cursor,v_cursor_id))\n  ORDER BY CASE WHEN v_order='nome_asc' THEN a.sort_name END ASC NULLS LAST,"
      }
    ]
  },
  {
    "sig": "public.search_global_entities(uuid,text,text[],integer,double precision,timestamp with time zone,timestamp with time zone,uuid)",
    "digest": "3f650bd49947f1b36ddf00da00a6cd55",
    "edits": [
      {
        "from": "  v_query text := coalesce(trim(p_query), '');",
        "to": "  v_query text := coalesce(trim(p_query), '');\n  v_id_mode text := CASE WHEN v_query ~* '^klasse[[:space:]]*:' THEN 'klasse' WHEN (v_query ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_query ~ '[0-9]') THEN 'escola' ELSE 'texto' END;\n  v_identificador text := btrim(regexp_replace(v_query, '^klasse[[:space:]]*:', '', 'i'));"
      },
      {
        "from": "  v_tokens := regexp_split_to_array",
        "to": "  IF v_id_mode='klasse' AND (NOT (v_identificador ~ '^[[:alnum:]][[:alnum:]_./-]*$' AND v_identificador ~ '[0-9]') OR NOT ('aluno'=ANY(v_types))) THEN RETURN; END IF;\n\n  v_tokens := regexp_split_to_array"
      },
      {
        "from": "    select * from public.vw_search_alunos\n    union all select * from public.vw_search_turmas",
        "to": "    select * from public.vw_search_alunos where v_id_mode='texto'\n    union all\n    select v.id,v.escola_id,v.type,v.label,\n           CASE WHEN v_id_mode='klasse' OR (v_id_mode='escola' AND a.numero_processo IN (v_identificador,upper(v_identificador)) AND NOT coalesce(a.numero_processo_legado IN (v_identificador,upper(v_identificador)),false)) THEN a.numero_processo ELSE a.numero_processo_legado END,\n           v.search_text,v.updated_at,v.created_at\n    from public.alunos a\n    join public.vw_search_alunos v on v.id=a.id and v.escola_id=a.escola_id\n    where a.escola_id=p_escola_id and 'aluno'=any(v_types)\n      and ((v_id_mode='escola' AND (a.numero_processo_legado IN (v_identificador,upper(v_identificador)) OR (a.numero_processo IN (v_identificador,upper(v_identificador)) AND NOT EXISTS (\n        SELECT 1 FROM public.alunos official\n        JOIN public.vw_search_alunos visible ON visible.escola_id=official.escola_id AND visible.id=official.id\n        WHERE official.escola_id=p_escola_id AND official.numero_processo_legado IN (v_identificador,upper(v_identificador)))))) OR (v_id_mode='klasse' AND a.numero_processo IN (v_identificador,upper(v_identificador))))\n    union all select * from public.vw_search_turmas"
      },
      {
        "from": "      greatest(\n        case",
        "to": "      greatest(\n        case when b.type='aluno' and v_id_mode<>'texto' then 3::real else 0::real end,\n        case"
      },
      {
        "from": "      and (v_types is null or b.type = any(v_types))\n      and (\n        (",
        "to": "      and (v_types is null or b.type = any(v_types))\n      and (v_id_mode <> 'klasse' OR b.type='aluno')\n      and (\n        (b.type='aluno' AND v_id_mode<>'texto') OR ("
      }
    ]
  }
]$specs$::jsonb;
  spec jsonb; edit jsonb; fn regprocedure; ddl text; digest text;
  keep_owner oid; keep_acl aclitem[]; keep_definer boolean; from_text text;
BEGIN
  FOR spec IN SELECT value FROM jsonb_array_elements(specs) LOOP
    fn := to_regprocedure(spec->>'sig');
    IF fn IS NULL THEN RAISE EXCEPTION 'Student search predecessor is missing: %',spec->>'sig'; END IF;
    SELECT pg_get_functiondef(oid),md5(prosrc),proowner,proacl,prosecdef
      INTO STRICT ddl,digest,keep_owner,keep_acl,keep_definer FROM pg_proc WHERE oid=fn;
    IF digest IS DISTINCT FROM spec->>'digest' THEN
      RAISE EXCEPTION 'Student search predecessor changed: %',spec->>'sig';
    END IF;
    FOR edit IN SELECT value FROM jsonb_array_elements(spec->'edits') LOOP
      from_text:=edit->>'from';
      IF length(ddl)-length(replace(ddl,from_text,''))<>length(from_text) THEN
        RAISE EXCEPTION 'Student search edit anchor not unique: %',spec->>'sig';
      END IF;
      ddl:=replace(ddl,from_text,edit->>'to');
    END LOOP;
    EXECUTE ddl;
    IF EXISTS(SELECT 1 FROM pg_proc WHERE oid=fn AND
      (proowner<>keep_owner OR proacl IS DISTINCT FROM keep_acl OR prosecdef<>keep_definer)) THEN
      RAISE EXCEPTION 'Student search changed privileges: %',spec->>'sig';
    END IF;
  END LOOP;
END $student_process$;

-- The private-reader attestation pins the exact reviewed student reader.
-- Change only that pin; retain every RLS/Storage check and fail closed.
DO $student_search_attestation$
DECLARE
  guard_oid regprocedure := to_regprocedure('klasse_private.pedagogical_read_boundary_ready()');
  reader_oid regprocedure := to_regprocedure('public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb)');
  baseline text := '192d7138b8393c28c4133862834fcfdd';
  reviewed text := 'f64b792599997ba653312d40977bdb1f';
  ddl text; fingerprint text; reader_fingerprint text;
  keep_owner oid; keep_acl aclitem[]; keep_definer boolean;
BEGIN
  SELECT pg_get_functiondef(oid),md5(prosrc),proowner,proacl,prosecdef
    INTO STRICT ddl,fingerprint,keep_owner,keep_acl,keep_definer FROM pg_proc WHERE oid=guard_oid;
  SELECT md5(btrim(prosrc)) INTO STRICT reader_fingerprint FROM pg_proc WHERE oid=reader_oid;
  IF fingerprint IS DISTINCT FROM '4e00ceacac980caea597fa7ca41488de'
    OR reader_fingerprint IS DISTINCT FROM reviewed
    OR length(ddl)-length(replace(ddl,baseline,''))<>length(baseline) THEN
    RAISE EXCEPTION 'Student search privacy attestation predecessor mismatch';
  END IF;
  EXECUTE replace(ddl,baseline,reviewed);
  IF EXISTS(SELECT 1 FROM pg_proc WHERE oid=guard_oid AND
    (proowner<>keep_owner OR proacl IS DISTINCT FROM keep_acl OR prosecdef<>keep_definer)) THEN
    RAISE EXCEPTION 'Student search privacy attestation changed privileges';
  END IF;
  IF klasse_private.pedagogical_read_boundary_ready() IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Student search privacy boundary is not ready';
  END IF;
END $student_search_attestation$;
COMMIT;
