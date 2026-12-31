#!/usr/bin/env bash
# Two real connections: last seat, and the same request sent twice at once.
set -euo pipefail
: "${CORRECTION_PGURL:?disposable database only}"
[[ "$CORRECTION_PGURL" =~ @127\.0\.0\.1:[0-9]+/class_correction$ ]] || exit 1
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
q() { psql "$CORRECTION_PGURL" -v ON_ERROR_STOP=1 -qAt "$@"; }
IFS='|' read -r school year source target actor s1 s2 < <(q <<'SQL'
WITH d AS (SELECT * FROM public.turmas WHERE nome='10 H'), s AS (SELECT * FROM public.turmas WHERE nome='11 A')
SELECT d.escola_id,d.session_id,s.id,d.id,(SELECT user_id FROM public.escola_users WHERE escola_id=d.escola_id),a[1],a[2]
FROM d,s,LATERAL (SELECT array_agg(aluno_id ORDER BY id) a FROM public.matriculas WHERE turma_id=s.id) z;
SQL
)
for id in "$school" "$year" "$source" "$target" "$actor" "$s1" "$s2"; do [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "fixture incompleta"; exit 1; }; done
q -c "UPDATE public.turmas SET capacidade_maxima=1+(SELECT count(*) FROM public.matriculas WHERE turma_id='$target') WHERE id='$target'"
ctx="SET qa.school='$school'; SET qa.actor='$actor'; SET qa.live='true'; SET ROLE authenticated;"
revision() { q -c "$ctx" -c "SELECT public.klasse_class_correction_preview_v1('$school','$year','$1','$target')->>'revision'"; }
apply() { q -c "$ctx" -c "SELECT public.klasse_class_correction_apply_v1('$school','$year','$1','$source','$target','$2','QA pedido concorrente',true)->>'replayed'" >"$work/$3" 2>&1 || true; }
r1=$(revision "$s1"); r2=$(revision "$s2")
apply "$s1" "$r1" a & apply "$s1" "$r1" b & apply "$s2" "$r2" c & wait
cat "$work"/a "$work"/b "$work"/c
moved=$(q -c "SELECT count(*) FROM public.matriculas WHERE turma_id='$target' AND aluno_id IN('$s1','$s2')")
[[ "$moved" == 1 ]] || { echo "Entraram $moved alunos para uma vaga"; exit 1; }
archived=$(q -c "SELECT count(*) FROM internal.course_transfer_reviews_v1 r JOIN public.matriculas m ON m.id=r.matricula_id WHERE m.aluno_id IN('$s1','$s2')")
[[ "$archived" == 1 ]] || { echo "Arquivos: $archived"; exit 1; }
[[ "$(q -c 'SELECT count(*) FROM klasse_private.class_organization_nonce_v1')" == 0 ]]
echo CLASS_CORRECTION_CONCURRENCY_OK
