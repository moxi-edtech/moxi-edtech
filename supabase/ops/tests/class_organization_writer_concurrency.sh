#!/usr/bin/env bash
set -euo pipefail
: "${WRITER_PGURL:?disposable writer database only}"
[[ "$WRITER_PGURL" == "postgresql://postgres:postgres@127.0.0.1:5432/class_organization_writer" ]] || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Reuse only the isolated 62-student synthetic writer fixture. Two different
# actors review the same last seat before either request is applied.
IFS='|' read -r school year source target actor1 actor2 student1 student2 < <(psql "$WRITER_PGURL" -v ON_ERROR_STOP=1 -At <<'SQL'
WITH counts AS (
 SELECT escola_id,session_id,turma_id,count(*) n FROM public.matriculas GROUP BY 1,2,3
), src AS (SELECT * FROM counts WHERE n=58),
dst AS (SELECT * FROM counts WHERE n=1 ORDER BY turma_id LIMIT 1),
actor AS (SELECT u.user_id FROM public.escola_users u JOIN src ON src.escola_id=u.escola_id LIMIT 1),
new_actor AS (INSERT INTO public.escola_users SELECT escola_id,gen_random_uuid(),'diretor' FROM src RETURNING user_id),
students AS (SELECT array_agg(m.aluno_id ORDER BY m.id) a FROM public.matriculas m JOIN src ON m.turma_id=src.turma_id)
SELECT src.escola_id,src.session_id,src.turma_id,dst.turma_id,actor.user_id,new_actor.user_id,students.a[1],students.a[2]
FROM src,dst,actor,new_actor,students;
SQL
)
for id in "$school" "$year" "$source" "$target" "$actor1" "$actor2" "$student1" "$student2"; do [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || exit 1; done
psql "$WRITER_PGURL" -v ON_ERROR_STOP=1 <<SQL
UPDATE public.turmas SET capacidade_maxima=2 WHERE id='$target' AND escola_id='$school';
CREATE TABLE internal.qa_concurrent_note_snapshot AS SELECT to_jsonb(n)-'avaliacao_id' AS note FROM public.notas n WHERE n.escola_id='$school';
CREATE TABLE internal.qa_concurrent_fee_snapshot AS SELECT to_jsonb(f) AS fee FROM public.mensalidades f WHERE f.escola_id='$school';
SQL
review() {
 psql "$WRITER_PGURL" -v ON_ERROR_STOP=1 -qAt <<SQL
SET qa.school='$school';
SET qa.actor='$1';
SET qa.live='true';
SET ROLE authenticated;
SELECT p->>'revision' FROM public.klasse_class_organization_preview_v1('$school','$year','$2',NULL,'$target','individual') p WHERE p->>'allow'='true';
SQL
}
rev1=$(review "$actor1" "$student1")
rev2=$(review "$actor2" "$student2")
[[ "$rev1" =~ ^[0-9a-f]{32}$ && "$rev2" =~ ^[0-9a-f]{32}$ ]] || exit 1
apply() {
 psql "$WRITER_PGURL" -v ON_ERROR_STOP=1 -qAt <<SQL
SET qa.school='$school';
SET qa.actor='$1';
SET qa.live='true';
SET ROLE authenticated;
SELECT public.klasse_class_organization_apply_v1('$school','$year','$2','$source','$target','individual','$3','QA concorrência para última vaga',true);
SQL
}
apply "$actor1" "$student1" "$rev1" >"$work/a" 2>&1 & a=$!
apply "$actor2" "$student2" "$rev2" >"$work/b" 2>&1 & b=$!
ok=0
wait "$a" && ok=$((ok+1)) || true
wait "$b" && ok=$((ok+1)) || true
cat "$work/a" "$work/b"
[[ "$ok" -eq 1 ]] || { echo "Exactly one concurrent move must commit, got $ok" >&2; exit 1; }
grep -E 'A turma ou matrícula mudou|A operação não é elegível|lock timeout' "$work/a" "$work/b"
psql "$WRITER_PGURL" -v ON_ERROR_STOP=1 <<SQL
DO \$\$ BEGIN
 IF (SELECT count(*) FROM public.matriculas WHERE escola_id='$school' AND turma_id='$target')<>2
 OR (SELECT count(*) FROM public.matriculas WHERE escola_id='$school' AND turma_id='$source')<>57
 OR (SELECT count(*) FROM internal.course_transfer_reviews_v1 WHERE escola_id='$school')<>67
 OR EXISTS((SELECT note FROM internal.qa_concurrent_note_snapshot) EXCEPT ALL (SELECT to_jsonb(n)-'avaliacao_id' FROM public.notas n WHERE n.escola_id='$school'))
 OR EXISTS((SELECT to_jsonb(n)-'avaliacao_id' FROM public.notas n WHERE n.escola_id='$school') EXCEPT ALL (SELECT note FROM internal.qa_concurrent_note_snapshot))
 OR EXISTS((SELECT fee FROM internal.qa_concurrent_fee_snapshot) EXCEPT ALL (SELECT to_jsonb(f) FROM public.mensalidades f WHERE f.escola_id='$school'))
 OR EXISTS((SELECT to_jsonb(f) FROM public.mensalidades f WHERE f.escola_id='$school') EXCEPT ALL (SELECT fee FROM internal.qa_concurrent_fee_snapshot))
 OR EXISTS(SELECT 1 FROM klasse_private.class_organization_nonce_v1)
 OR EXISTS(SELECT 1 FROM public.balcao_pauta_turma_correction_nonce)
 THEN RAISE EXCEPTION 'Concurrent writer parity failed'; END IF;
 IF to_regclass('internal.academic_class_membership_events_v1') IS NOT NULL THEN
   IF (SELECT count(*) FROM internal.academic_class_membership_events_v1 e WHERE e.school_id='$school')<>129
      OR (SELECT count(*) FROM internal.academic_class_membership_events_v1 e WHERE e.school_id='$school'
        AND e.source_class_id='$source' AND e.target_class_id='$target' AND e.student_id IN('$student1','$student2')
        AND e.confirmed_revision IN('$rev1','$rev2'))<>1
   THEN RAISE EXCEPTION 'Concurrent temporal membership parity failed'; END IF;
 END IF;
END \$\$;
SELECT 'CLASS_ORGANIZATION_CONCURRENT_LAST_SEAT_OK';
SQL
