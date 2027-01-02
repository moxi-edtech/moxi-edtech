#!/usr/bin/env bash
# PostgreSQL 17 descartável apenas. Nunca produção/QA.
set -euo pipefail
case "${PGHOST:-}" in 127.0.0.1|localhost) ;; *) echo "local database only" >&2; exit 2;; esac
root="$(cd "$(dirname "$0")/../../.." && pwd)"; cd "$root"
run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }

run -f supabase/ops/tests/school_whatsapp_transport_fixture.sql >/dev/null
# Rollback limpo antes de qualquer evidência Meta, depois reinstala.
run -f supabase/ops/candidates/school_whatsapp_transport_v1.sql >/dev/null
run -f supabase/ops/candidates/school_whatsapp_transport_v1_rollback.sql >/dev/null
echo "ok: rollback sem evidência repõe o estado anterior"
run -f supabase/ops/candidates/school_whatsapp_transport_v1.sql >/dev/null
run -f supabase/ops/tests/school_whatsapp_transport_cases.sql

# Concorrência: dois claims simultâneos nunca entregam a mesma mensagem.
run >/dev/null <<'SQL'
set test.uid='11111111-1111-4111-8111-111111111111';
set test.super='yes'; set test.live='yes';
insert into public.communication_outbox
  (school_id, message_type, recipient_type, body, status, idempotency_key, metadata)
select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'school_notice', 'encarregado',
       'Olá', 'draft', 'conc-' || g, '{"phone":"244900000001"}'
  from generate_series(1, 20) g;
-- Alfa ficou sem transporte após rotação nos casos: reactiva WAHA ligado.
update public.school_notification_providers set status='connected'
 where school_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and provider_type='whatsapp_waha';
select public.school_whatsapp_transport_activate_v1(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','whatsapp_waha',null,null,
  'Reactivação WAHA para concorrência');
update public.communication_outbox set status='queued'
 where idempotency_key like 'conc-%';
SQL
claim() {
  psql -X -Atq -v ON_ERROR_STOP=1 -c \
    "set role service_role; select id from public.claim_communication_outbox(25) order by id" \
    > "$1"
}
claim /tmp/claim-a.txt & pa=$!
claim /tmp/claim-b.txt & pb=$!
wait $pa; wait $pb
overlap="$(comm -12 <(sort /tmp/claim-a.txt) <(sort /tmp/claim-b.txt) | wc -l)"
total="$(cat /tmp/claim-a.txt /tmp/claim-b.txt | sort -u | wc -l)"
[ "$overlap" = "0" ] || { echo "claim duplicado entre workers" >&2; exit 1; }
[ "$total" = "20" ] || { echo "claim entregou $total de 20" >&2; exit 1; }
echo "ok: claims concorrentes sem duplicados (20 mensagens)"

# Com evidência Meta, o rollback recusa apagar.
if run -f supabase/ops/candidates/school_whatsapp_transport_v1_rollback.sql 2>/dev/null; then
  echo "rollback apagou evidência Meta" >&2; exit 1
fi
echo "ok: rollback recusa apagar evidência"
