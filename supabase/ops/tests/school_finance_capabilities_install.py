#!/usr/bin/env python3
"""Prints the installed functions that the candidate changes, read from the repository without editing them."""
import re
from pathlib import Path

root = Path(__file__).resolve().parents[2]


def body(path: str, signature: str) -> str:
    sql = (root / path).read_text(encoding="utf-8")
    starts = [m.start() for m in re.finditer(r"CREATE (?:OR REPLACE )?FUNCTION\s+" + re.escape(signature) + r"\(", sql)]
    if len(starts) != 1:
        raise SystemExit(f"{signature}: {len(starts)} definitions in {path}")
    tag = re.compile(r"\bAS\s+(\$\w*\$)", re.I).search(sql, starts[0])
    end = sql.index(tag.group(1), tag.end()) + len(tag.group(1))
    return sql[starts[0]:sql.index(";", end) + 1]


print("SET client_min_messages=warning;\nSET check_function_bodies=off;\nSET search_path=public,extensions;")
for name in ("20260821140000_school_operating_profile_foundation", "20260821150000_school_profile_audit_logs",
             "20260821160000_school_operating_profile_admin_rpc"):
    print((root / f"migrations/{name}.sql").read_text(encoding="utf-8"))
carnet = (root / "migration_candidates/financeiro_reaplicar_propinas_em_falta.sql").read_text(encoding="utf-8")
print(carnet[carnet.index("CREATE OR REPLACE FUNCTION financeiro.gerar_carnet_anual(p_matricula_id uuid, p_inicio"):
             carnet.index("CREATE OR REPLACE FUNCTION public.gerar_mensalidades_nova_matricula()")])
for path, signature in (
    ("migration_candidates/financeiro_reaplicar_propinas_em_falta.sql", "public.gerar_mensalidades_nova_matricula"),
    ("migrations/20261230173728_financeiro_ledger_cobranca_servico.sql", "public.fn_ledger_servico_do_pagamento"),
    ("ops/tests/admission_checkout_incremental_fixture.sql", "public.admissao_finalizar_matricula"),
    ("migrations/20280128000500_admission_receiving_history.sql", "public.admissao_checkout_financeiro_v1"),
    ("migrations/20270826128000_rematricula_contract_parity.sql", "public.prevent_rematricula_grant_with_origin_debt"),
    ("migrations/20271029235910_lifecycle_persisted_status_contract_v3.sql", "public.rematricula_em_massa"),
    ("migrations/20271112100000_rematricula_finalization_payment_guard.sql", "public._assert_rematricula_payment_proof"),
    ("migrations/20270826129000_rematricula_retention_repeat.sql", "public.aluno_iniciar_rematricula"),
):
    print(body(path, signature))
print("CREATE TRIGGER tr_gerar_mensalidades_matricula AFTER INSERT ON public.matriculas FOR EACH ROW EXECUTE FUNCTION public.gerar_mensalidades_nova_matricula();")
