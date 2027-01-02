#!/usr/bin/env bash
# Creates a fresh local database, applies the published migrations plus every fiscal candidate,
# and runs the module assertions. Local PostgreSQL 17 only: refuses any other host.
set -euo pipefail
cd "$(dirname "$0")/../../.."
: "${PGHOST:?}" "${PGUSER:?}" "${PGPASSWORD:?}"
case "$PGHOST" in localhost|127.0.0.1) ;; *) echo "Refusing non-local host" >&2; exit 1 ;; esac
db="${FISCAL_MODULE_DB:-fiscal_module_test}"
[[ "$db" == fiscal_module_* ]] || { echo "Refusing database name $db" >&2; exit 1; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
source_sql=supabase/migrations/20271203004000_documentos_individuais_gratuidade_ssot.sql
awk '/^CREATE OR REPLACE FUNCTION public\._aluno_documento_autorizar\(/{on=1} on{print} on&&/^REVOKE ALL ON FUNCTION public\._aluno_documento_autorizar/{exit}' "$source_sql" > "$tmp/portal_auth.sql"
grep -q 'DOCUMENT_STUDENT_FORBIDDEN' "$tmp/portal_auth.sql" || { echo "Portal authority not found in $source_sql" >&2; exit 1; }
# Published functions, verbatim, from migrations whose remaining content needs the whole schema.
extract() { # migration, function, last line
  awk -v f="FUNCTION public.$2(" -v e="$3" 'index($0,f)&&/^CREATE/{on=1} on{print} on&&$0==e{exit}' "supabase/migrations/$1" | tee -a "$tmp/published.sql" | grep -qxF -- "$3" \
    || { echo "$2 not found in $1" >&2; exit 1; }
}
extract 20271203004000_documentos_individuais_gratuidade_ssot.sql documento_individual_sync_pagamento '$$;'
extract 20271203004000_documentos_individuais_gratuidade_ssot.sql _documento_pagamento_vincular_intent '$link$;'
extract 20271015110000_fix_validar_pagamento_idempotency.sql validar_pagamento '$function$'; echo ';' >> "$tmp/published.sql"
extract 20270521162000_block_future_mensalidade_payment_when_prior_open.sql financeiro_settle_pagamento '$$;'
extract 20260127020400_klasse_p0_aggregates_outbox_worker.sql block_paid_lancamento_update '$$ LANGUAGE plpgsql;'
extract 20260718124000_fix_active_rpc_lint_batch_1.sql registrar_venda_avulsa '$function$;'
export PGOPTIONS='-c client_min_messages=warning'
PGDATABASE=postgres psql -qX -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db"
export PGDATABASE="$db"
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -v portal_auth_sql="$tmp/portal_auth.sql" -v published_sql="$tmp/published.sql" -f supabase/ops/tests/fiscal_module_pg17_fixture.sql
[[ "${1:-}" == --prepare-only ]] && exit 0
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f supabase/ops/tests/fiscal_module_pg17_assert.sql
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f supabase/ops/tests/fiscal_module_pg17_sources_assert.sql
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f supabase/ops/tests/financeiro_ledger_estornos_assert.sql
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f supabase/ops/tests/financeiro_ledger_cobranca_servico_assert.sql
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f supabase/ops/tests/reconcile_ledger_servicos_setembro_assert.sql
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f supabase/ops/tests/fiscal_unified_activation_assert.sql
echo "PASS: fiscal module on PostgreSQL $(psql -XAtc 'show server_version')"
