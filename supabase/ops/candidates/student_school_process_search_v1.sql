-- Read-only search contract; no table/index rebuild, data rewrite or ACL change.
-- Apply only to the verified installed definitions, before the compatible UI change.
BEGIN;
SET LOCAL lock_timeout='4s';
DO $student_process$
DECLARE
  specs constant jsonb := $specs$[
  {
    "sig": "public.search_alunos_global(uuid,text,integer)",
    "digest": "d5d56eefd37c70d1c23d67b2a61f3a3e",
    "edits": [
      {
        "from": "        similarity(coalesce(a.numero_processo, ''), v_query)",
        "to": "        CASE WHEN a.numero_processo_legado IN (v_query, upper(v_query)) THEN 3.0::real\n             WHEN a.numero_processo IN (v_query, upper(v_query)) THEN 2.0::real ELSE 0.0::real END,\n        similarity(coalesce(a.numero_processo, ''), v_query)"
      },
      {
        "from": "        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25",
        "to": "        OR a.numero_processo_legado IN (v_query, upper(v_query))\n        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25"
      },
      {
        "from": "      a.numero_processo AS processo,",
        "to": "      coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) AS processo,"
      }
    ]
  },
  {
    "sig": "public.secretaria_list_alunos_kf2(uuid,text,text,integer,integer,integer,timestamp with time zone,uuid)",
    "digest": "06759f4b782d31c658e0ec0517564d26",
    "edits": [
      {
        "from": "    a.numero_processo AS numero_processo,",
        "to": "    coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) AS numero_processo,\n    CASE WHEN a.numero_processo_legado IN (pr.q, upper(pr.q)) THEN 1 ELSE 0 END AS match_escola,"
      },
      {
        "from": "  WHERE pr.q_tsquery IS NULL OR a.secretaria_search_tsv @@ pr.q_tsquery",
        "to": "  WHERE pr.q_tsquery IS NULL OR a.secretaria_search_tsv @@ pr.q_tsquery\n     OR a.numero_processo_legado IN (pr.q, upper(pr.q))"
      },
      {
        "from": "  SELECT origem, id, aluno_id, nome, email, responsavel, telefone_responsavel, status, created_at, numero_processo_login, numero_processo, bi_numero\n  FROM alunos_status",
        "to": "  SELECT origem, id, aluno_id, nome, email, responsavel, telefone_responsavel, status, created_at, numero_processo_login, numero_processo, bi_numero, match_escola\n  FROM alunos_status"
      },
      {
        "from": "  SELECT origem, id, aluno_id, nome, email, responsavel, telefone_responsavel, status, created_at, numero_processo_login, numero_processo, bi_numero\n  FROM candidaturas_pendentes",
        "to": "  SELECT origem, id, aluno_id, nome, email, responsavel, telefone_responsavel, status, created_at, numero_processo_login, numero_processo, bi_numero, 0 AS match_escola\n  FROM candidaturas_pendentes"
      },
      {
        "from": "SELECT u.*\nFROM unioned u\nJOIN query_params pr ON true\nWHERE pr.cursor_created_at IS NULL\n   OR (u.created_at, u.id) < (pr.cursor_created_at, pr.cursor_id)\nORDER BY u.created_at DESC, u.id DESC",
        "to": "SELECT u.origem,u.id,u.aluno_id,u.nome,u.email,u.responsavel,u.telefone_responsavel,u.status,u.created_at,u.numero_processo_login,u.numero_processo,u.bi_numero\nFROM unioned u\nJOIN query_params pr ON true\nWHERE pr.cursor_created_at IS NULL\n   OR (u.match_escola, u.created_at, u.id) < (\n       CASE WHEN pr.q IS NOT NULL AND EXISTS (\n         SELECT 1 FROM public.alunos cursor_aluno\n         WHERE cursor_aluno.escola_id=pr.escola_id AND cursor_aluno.id=pr.cursor_id\n           AND cursor_aluno.numero_processo_legado IN (pr.q, upper(pr.q))\n       ) THEN 1 ELSE 0 END, pr.cursor_created_at, pr.cursor_id)\nORDER BY u.match_escola DESC, u.created_at DESC, u.id DESC"
      }
    ]
  },
  {
    "sig": "public.search_alunos_global_min(uuid,text,integer)",
    "digest": "38dee3f9241c4ae33cb3ed2d85315be6",
    "edits": [
      {
        "from": "        similarity(coalesce(a.numero_processo, ''), v_query)",
        "to": "        CASE WHEN a.numero_processo_legado IN (v_query, upper(v_query)) THEN 3.0::real\n             WHEN a.numero_processo IN (v_query, upper(v_query)) THEN 2.0::real ELSE 0.0::real END,\n        similarity(coalesce(a.numero_processo, ''), v_query)"
      },
      {
        "from": "        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25",
        "to": "        OR a.numero_processo_legado IN (v_query, upper(v_query))\n        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25"
      }
    ]
  },
  {
    "sig": "public.search_alunos_global_min(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)",
    "digest": "4da41fccb86361c291340963addbf7df",
    "edits": [
      {
        "from": "        similarity(coalesce(a.numero_processo, ''), v_query)",
        "to": "        CASE WHEN a.numero_processo_legado IN (v_query, upper(v_query)) THEN 3.0::real\n             WHEN a.numero_processo IN (v_query, upper(v_query)) THEN 2.0::real ELSE 0.0::real END,\n        similarity(coalesce(a.numero_processo, ''), v_query)"
      },
      {
        "from": "        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25",
        "to": "        OR a.numero_processo_legado IN (v_query, upper(v_query))\n        OR similarity(coalesce(a.numero_processo, ''), v_query) > 0.25"
      }
    ]
  },
  {
    "sig": "klasse_private.pedagogical_academic_search(uuid,text,integer,double precision,timestamp with time zone,timestamp with time zone,uuid)",
    "digest": "cdbdf0891af3ce43aa2ec67c0a61785b",
    "edits": [
      {
        "from": "   CASE WHEN public.normalize_search_text(a.numero_processo)=v_query THEN 3::double precision",
        "to": "   CASE WHEN public.normalize_search_text(a.numero_processo_legado)=v_query THEN 3::double precision\n        WHEN public.normalize_search_text(a.numero_processo)=v_query THEN 2::double precision"
      },
      {
        "from": "public.normalize_search_text(a.nome_completo,a.nome,a.numero_processo)",
        "to": "public.normalize_search_text(a.nome_completo,a.nome,a.numero_processo,a.numero_processo_legado)"
      }
    ]
  },
  {
    "sig": "public.klasse_pedagogical_students_page_v1(uuid,uuid,jsonb)",
    "digest": "54f011c17f5bd34ae2e81b56c7f6348d",
    "edits": [
      {
        "from": "  SELECT a.id,a.nome,a.numero_processo,a.status,a.created_at,",
        "to": "  SELECT a.id,a.nome,coalesce(nullif(btrim(a.numero_processo_legado), ''), a.numero_processo) AS numero_processo,a.status,a.created_at,"
      },
      {
        "from": "public.normalize_search_text(a.nome,a.nome_completo,a.numero_processo)",
        "to": "public.normalize_search_text(a.nome,a.nome_completo,a.numero_processo,a.numero_processo_legado)"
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
COMMIT;
