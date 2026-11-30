#!/usr/bin/env bash
set -euo pipefail
P=(psql -X -v ON_ERROR_STOP=1)
wait_ready() {
  for i in $(seq 1 100); do
    if [[ "$("${P[@]}" -Atc "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='$1' AND wait_event='PgSleep')")" == t ]]; then return 0; fi
    sleep 0.1
  done
  echo "Concurrent transaction did not reach its hold point"; exit 1
}
# Child insert takes a SHARE lock on its period. A concurrent parent update
# must wait, then re-check after commit and reject the identity change.
PGAPPNAME=academic-child "${P[@]}" -c "BEGIN; INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo) VALUES(aid(1),aid(91),aid(45),2025,2,'NPP'); SELECT pg_sleep(5); COMMIT;" >/tmp/academic-child.log 2>&1 &
holder=$!
wait_ready academic-child
# Tenant B is independent, including during a tenant A write.
PGOPTIONS='-c statement_timeout=2s' "${P[@]}" -c "INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo) VALUES(aid(2),aid(92),aid(42),2026,1,'NPP');"
if "${P[@]}" -c "UPDATE public.periodos_letivos SET numero=3 WHERE id=aid(45)" >/tmp/academic-parent.log 2>&1; then
  echo 'Parent unexpectedly changed after child insert'; exit 1
fi
grep -q ASSESSMENT_PARENT_IDENTITY_IN_USE /tmp/academic-parent.log
wait "$holder"
# Reverse race: parent changes first, child must see the changed identity.
"${P[@]}" -c "INSERT INTO public.periodos_letivos VALUES(aid(46),aid(1),aid(11),'TRIMESTRE',3);"
PGAPPNAME=academic-parent "${P[@]}" -c "BEGIN; UPDATE public.periodos_letivos SET numero=4 WHERE id=aid(46); SELECT pg_sleep(5); COMMIT;" >/tmp/academic-parent-hold.log 2>&1 &
holder=$!
wait_ready academic-parent
if "${P[@]}" -c "INSERT INTO public.avaliacoes(escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,tipo) VALUES(aid(1),aid(91),aid(46),2025,3,'NPP')" >/tmp/academic-child-blocked.log 2>&1; then
  echo 'Child unexpectedly inserted with stale term'; exit 1
fi
grep -q ASSESSMENT_ACADEMIC_CONTEXT_INVALID /tmp/academic-child-blocked.log
wait "$holder"
echo 'academic_integrity_concurrency OK'
