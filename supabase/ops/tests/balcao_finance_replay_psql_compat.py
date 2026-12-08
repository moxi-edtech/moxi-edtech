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


def stage(root: Path):
    # Compute both before writing either; any source drift fails closed.
    staged = {name: adapt(name, (root / name).read_bytes()) for name in DIGESTS}
    staged[AUDIT] = adapt_audit((root / AUDIT).read_bytes())
    for name, body in staged.items():
        (root / name).write_bytes(body)
        print("STAGED-COMPAT historical SQL compatibility", name, "original sha256", DIGESTS.get(name, AUDIT_DIGEST))
