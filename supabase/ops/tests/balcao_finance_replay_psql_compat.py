"""Adapt two audited psql repair scripts for disposable empty CI replay only.

Never run on a hosted database. Preserve the original function SQL and all
conservation assertions. Real historical cohorts are not fixtures; the CI
variant must prove they are absent, then check the actual empty-data path.
"""
from hashlib import sha256
from pathlib import Path

PAYMENT = "20260924000000_fix_registrar_pagamento_ledger_pago.sql"
TUITION = "20260924010000_fix_gerar_mensalidades_preco_zero.sql"
DIGESTS = {
    PAYMENT: "a945e4ddf154794ede2113afa89826de1dd5a3fbfd79f22e50cec18f2dd409f6",
    TUITION: "73fa338127b46a0682583b6e1178be9e7cf217bb20e69920561a7dcb9d38788a",
}
SCHOOL = "f406f5a7-a077-431c-b118-297224925726"


def replace_once(sql, old, new):
    if sql.count(old) != 1:
        raise RuntimeError("Unexpected audited historical SQL fragment")
    return sql.replace(old, new, 1)


def empty_guard(extra_predicates):
    conditions = [
        f"EXISTS (SELECT 1 FROM public.escolas WHERE id = '{SCHOOL}')",
        f"EXISTS (SELECT 1 FROM public.mensalidades WHERE escola_id = '{SCHOOL}')",
        *extra_predicates,
    ]
    return (
        "DO $ci_empty_finance$\nBEGIN\n  IF "
        + "\n     OR ".join(conditions)
        + "\n  THEN RAISE EXCEPTION 'CI_REPLAY_REAL_HISTORICAL_COHORT_PRESENT'; END IF;\n"
        "END $ci_empty_finance$;\n"
    )


def adapt(name, raw):
    if sha256(raw).hexdigest() != DIGESTS[name]:
        raise RuntimeError(f"Unreviewed historical SQL: {name}")
    sql = raw.decode("utf-8")
    sql = replace_once(sql, "\\set ON_ERROR_STOP on", "-- CI: SQL executor stops on error.")
    if name == PAYMENT:
        sql = replace_once(sql, "\\echo 'Smoke test passou: a armadilha 09/2026 do Adilson paga, ledger intacto.'",
                           "-- CI: empty-data smoke test executed; historical live cohort not present.")
        sql = replace_once(sql, "\\echo 'Migração aplicada.'", "-- CI: migration applied.")
        guard = empty_guard([
            "EXISTS (SELECT 1 FROM public.mensalidades WHERE id IN "
            "('701f821d-555e-459f-9d78-70ac050ba726','e5326df5-ad49-407e-9bc2-2453afab7458','99e4827a-747f-4ed2-b9a8-00df21a8dc4b'))",
            f"EXISTS (SELECT 1 FROM public.financeiro_lancamentos WHERE escola_id = '{SCHOOL}')",
        ])
        anchor = "-- ---------------------------------------------------------------- BACKUP ----"
        sql = replace_once(sql, anchor, guard + "\n" + anchor)
        sql = replace_once(sql, "IF n <> 2 THEN RAISE EXCEPTION 'VERIFICAÇÃO FALHOU: só % de 2 mensalidades viraram', n; END IF;",
                           "IF n <> 0 THEN RAISE EXCEPTION 'CI: unexpected historical paid rows: %', n; END IF;")
        sql = replace_once(sql, "(SELECT n_pago FROM _verif_20260924) + 2", "(SELECT n_pago FROM _verif_20260924)")
        sql = replace_once(sql, "(SELECT n_pendente FROM _verif_20260924) - 2", "(SELECT n_pendente FROM _verif_20260924)")
        sql = replace_once(sql, "o número de mensalidades pagas não subiu exatamente 2", "CI: paid count changed on empty cohort")
        sql = replace_once(sql, "o número de mensalidades pendentes não desceu exatamente 2", "CI: pending count changed on empty cohort")
        # The original positive smoke test is tied to a real fee and actor.
        # Do not fabricate real identities. Check the actual missing-fee path.
        start = sql.index("DO $$\nDECLARE\n  r jsonb;")
        end = sql.index("END $$;", start) + len("END $$;")
        sql = sql[:start] + """DO $ci_missing_fee$
DECLARE r jsonb; missing_id uuid := gen_random_uuid();
BEGIN
  IF EXISTS (SELECT 1 FROM public.mensalidades WHERE id=missing_id) THEN
    RAISE EXCEPTION 'CI: generated missing fee ID collision';
  END IF;
  r := public.registrar_pagamento(missing_id, 'cash'::text, NULL::text, NULL::numeric, NULL::date);
  IF r->>'ok' IS DISTINCT FROM 'false'
     OR r->>'erro' IS DISTINCT FROM 'Mensalidade não encontrada.' THEN
    RAISE EXCEPTION 'CI: missing fee contract failed: %', r;
  END IF;
  RAISE NOTICE 'CI: missing-fee path verified; real historical positive smoke is not applicable';
END $ci_missing_fee$;""" + sql[end:]
    elif name == TUITION:
        guard = empty_guard([
            "EXISTS (SELECT 1 FROM public.turmas WHERE id IN "
            "('52515a97-5aa5-4087-9de2-a771c0fce453','501fc032-ec7b-478e-96c6-0d480b7e80c4'))",
            f"EXISTS (SELECT 1 FROM public.matriculas WHERE escola_id = '{SCHOOL}')",
        ])
        sql = replace_once(sql, "BEGIN;\n\nCREATE OR REPLACE FUNCTION", guard + "\nBEGIN;\n\nCREATE OR REPLACE FUNCTION")
        # Both real cohorts are absent. Assert a successful zero result
        # and conservation, including NULL-safe assertions on all counters.
        sql = replace_once(sql, "IF (v_res->>'geradas')::int <> 0 THEN", "IF (v_res->>'geradas')::int IS DISTINCT FROM 0 THEN")
        sql = replace_once(sql, "IF (v_res->>'sem_preco')::int <> 1 THEN", "IF (v_res->>'sem_preco')::int IS DISTINCT FROM 0 THEN")
        sql = replace_once(sql, "PROVA A FALHOU: sem_preco = % (esperava 1)", "CI: coorte ausente sem_preco = % (esperava 0)")
        sql = replace_once(sql, "IF (v_res->>'geradas')::int < 1 THEN", "IF (v_res->>'geradas')::int IS DISTINCT FROM 0 THEN")
        sql = replace_once(sql, "turma com preco nao gerou nada (%)", "CI: coorte ausente gerou cobrancas (%)")
        sql = replace_once(sql, "IF (v_res->>'sem_preco')::int <> 0 THEN", "IF (v_res->>'sem_preco')::int IS DISTINCT FROM 0 THEN")
        sql = replace_once(sql, "PROVA A (turma sem preco): %", "CI: primeira coorte ausente: %")
        sql = replace_once(sql, "PROVA B (turma com preco): %", "CI: segunda coorte ausente: %")
        sql = replace_once(sql, "Verificacao passou: guarda de preco activa, provas A e B conformes, mensalidades intactas (%).",
                           "CI: guarda de preco e caminhos vazios verificados; provas historicas com dados reais nao aplicaveis; mensalidades intactas (%).")
    if any(line.lstrip().startswith("\\") for line in sql.splitlines()):
        raise RuntimeError(f"Unadapted psql metacommand: {name}")
    # The function bodies (including security/ACL clauses) must be byte-identical.
    original = raw.decode("utf-8")
    begin = "CREATE OR REPLACE FUNCTION public."
    end = "$function$;"
    if original[original.index(begin):original.index(end)+len(end)] != sql[sql.index(begin):sql.index(end)+len(end)]:
        raise RuntimeError(f"Historical function body changed: {name}")
    return sql.encode("utf-8")



AUDIT = "20261006205358_standardize_updated_by_and_full_audit_history.sql"
AUDIT_DIGEST = "76ef094ef96360d5235c0327a2dff0c275128419f3669c783787e4824ac9753b"


def adapt_audit(raw):
    if sha256(raw).hexdigest() != AUDIT_DIGEST:
        raise RuntimeError(f"Unreviewed historical SQL: {AUDIT}")
    sql = raw.decode("utf-8")
    # With standard_conforming_strings=on, the historical two-backslash
    # ESCAPE literal is two characters and PostgreSQL rejects it (22025).
    # Use a single explicit escape character and preserve literal underscores.
    for old, new in (
        (r"c.relname not like '\\_bk\\_%' escape '\\'", "c.relname not like '!_bk!_%' escape '!'"),
        (r"c.relname not like '%\\_archive' escape '\\'", "c.relname not like '%!_archive' escape '!'"),
        (r"c.relname not like '%\\_audit' escape '\\'", "c.relname not like '%!_audit' escape '!'"),
    ):
        sql = replace_once(sql, old, new)
    return sql.encode("utf-8")



PROFILE_CAST = "20261128020002_fix_tenant_profiles_by_ids_role_cast.sql"
PROFILE_SCOPE = "20280126000200_school_staff_effective_read_scope.sql"
PROFILE_DIGESTS = {
    PROFILE_CAST: "26bcd404734d8308f13a12cd5464e1568938b05e9d2bf186676a8f46f184251f",
    PROFILE_SCOPE: "14051f08f6cc805fb9901182833932a8191ff87a966c54cb21f4ec9a39d3dd35",
}


def adapt_profile_return(name, raw):
    if sha256(raw).hexdigest() != PROFILE_DIGESTS[name]:
        raise RuntimeError(f"Unreviewed historical SQL: {name}")
    sql = raw.decode("utf-8")
    if name == PROFILE_CAST:
        begin, end = "create or replace function public.tenant_profiles_by_ids(", "\n$$;"
        previous, following = "numero_processo_login", "numero_login"
    elif name == PROFILE_SCOPE:
        begin, end = "CREATE OR REPLACE FUNCTION public.tenant_profiles_by_ids(", "\nEND $$;"
        previous, following = "numero_login", "numero_processo_login"
    else:
        raise RuntimeError("Unsupported profile transition")
    if sql.count(begin) != 1:
        raise RuntimeError("Unexpected profile function definition")
    start = sql.index(begin)
    stop = sql.index(end, start) + len(end)
    definition = sql[start:stop]
    # Execute the authentic definition verbatim, within one atomic SQL block.
    # All ACL entries, grant options, owner and comment are restored and
    # compared; no CASCADE, no inferred/default grant as a replacement.
    block = """DO $ci_profile_return$
DECLARE
  signature CONSTANT text := 'public.tenant_profiles_by_ids(uuid[])';
  old_oid oid := to_regprocedure(signature);
  new_oid oid;
  old_owner oid;
  new_owner oid;
  old_acl jsonb;
  new_acl jsonb;
  old_comment text;
  old_names text[];
  expected_names CONSTANT text[] := ARRAY['p_user_ids','user_id','nome','email','telefone','role','@PREVIOUS@','escola_id','current_escola_id','created_at','last_login'];
  expected_new_names CONSTANT text[] := ARRAY['p_user_ids','user_id','nome','email','telefone','role','@FOLLOWING@','escola_id','current_escola_id','created_at','last_login'];
  entry record;
  grantee_name text;
BEGIN
  IF old_oid IS NULL THEN RAISE EXCEPTION 'CI_PROFILE_MISSING_PREDECESSOR'; END IF;
  SELECT p.proowner,p.proargnames,obj_description(p.oid,'pg_proc')
    INTO STRICT old_owner,old_names,old_comment FROM pg_proc p WHERE p.oid=old_oid;
  IF old_names IS DISTINCT FROM expected_names THEN
    RAISE EXCEPTION 'CI_PROFILE_UNEXPECTED_PREDECESSOR: %',old_names;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_depend d WHERE d.refclassid='pg_proc'::regclass AND d.refobjid=old_oid) THEN
    RAISE EXCEPTION 'CI_PROFILE_DEPENDENCY_REQUIRES_REVIEW';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=old_oid AND d.deptype IN ('e','i')) THEN
    RAISE EXCEPTION 'CI_PROFILE_EXTENSION_OR_INTERNAL_DEPENDENCY';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_array(a.grantor,a.grantee,a.privilege_type,a.is_grantable)
    ORDER BY a.grantor,a.grantee,a.privilege_type,a.is_grantable),'[]'::jsonb)
    INTO old_acl FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=old_oid;
  -- Only owner-issued EXECUTE grants are expected here. Delegated chains
  -- require a reviewed restoration order, never a lossy approximation.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(old_acl) a
    WHERE (a->>0)::oid<>old_owner OR a->>2<>'EXECUTE') THEN
    RAISE EXCEPTION 'CI_PROFILE_UNEXPECTED_ACL_GRANTOR';
  END IF;
  EXECUTE 'DROP FUNCTION ' || signature || ' RESTRICT';
  EXECUTE $ci_authentic_profile_definition$@DEFINITION@$ci_authentic_profile_definition$;
  new_oid := to_regprocedure(signature);
  IF new_oid IS NULL THEN RAISE EXCEPTION 'CI_PROFILE_RECREATE_FAILED'; END IF;
  EXECUTE format('ALTER FUNCTION %s OWNER TO %I',signature,pg_get_userbyid(old_owner));
  -- Remove every default grant, including PUBLIC. Rebuild the exact snapshot.
  FOR entry IN SELECT DISTINCT a.grantee FROM pg_proc p
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=new_oid
  LOOP
    grantee_name := CASE WHEN entry.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(entry.grantee)) END;
    EXECUTE format('REVOKE ALL PRIVILEGES ON FUNCTION %s FROM %s RESTRICT',signature,grantee_name);
  END LOOP;
  FOR entry IN SELECT (a->>1)::oid grantee,(a->>3)::boolean grantable FROM jsonb_array_elements(old_acl) a
  LOOP
    grantee_name := CASE WHEN entry.grantee=0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(entry.grantee)) END;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s%s',signature,grantee_name,
      CASE WHEN entry.grantable THEN ' WITH GRANT OPTION' ELSE '' END);
  END LOOP;
  IF old_comment IS NOT NULL THEN
    EXECUTE format('COMMENT ON FUNCTION %s IS %L',signature,old_comment);
  END IF;
  SELECT p.proowner,p.proargnames INTO STRICT new_owner,old_names FROM pg_proc p WHERE p.oid=new_oid;
  SELECT coalesce(jsonb_agg(jsonb_build_array(a.grantor,a.grantee,a.privilege_type,a.is_grantable)
    ORDER BY a.grantor,a.grantee,a.privilege_type,a.is_grantable),'[]'::jsonb)
    INTO new_acl FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=new_oid;
  IF new_owner IS DISTINCT FROM old_owner OR new_acl IS DISTINCT FROM old_acl OR old_names IS DISTINCT FROM expected_new_names
     OR obj_description(new_oid,'pg_proc') IS DISTINCT FROM old_comment THEN
    RAISE EXCEPTION 'CI_PROFILE_RECREATE_PARITY_FAILED: owner %, acl %, names %',new_owner,new_acl,old_names;
  END IF;
  RAISE NOTICE 'CI: profile OUT transition @PREVIOUS@ -> @FOLLOWING@; owner and ACL preserved';
END $ci_profile_return$;"""
    block = block.replace("@PREVIOUS@", previous).replace("@FOLLOWING@", following).replace("@DEFINITION@", definition)
    if block.count(definition) != 1:
        raise RuntimeError("Historical profile definition changed")
    return (sql[:start] + block + sql[stop:]).encode("utf-8")


def stage(root: Path):
    # Compute every adaptation before writing; any source drift fails closed.
    staged = {name: adapt(name, (root / name).read_bytes()) for name in DIGESTS}
    staged[AUDIT] = adapt_audit((root / AUDIT).read_bytes())
    staged.update({name: adapt_profile_return(name, (root / name).read_bytes()) for name in PROFILE_DIGESTS})
    for name, body in staged.items():
        (root / name).write_bytes(body)
        print("STAGED-COMPAT historical SQL compatibility", name, "original sha256", DIGESTS.get(name, PROFILE_DIGESTS.get(name, AUDIT_DIGEST)))
