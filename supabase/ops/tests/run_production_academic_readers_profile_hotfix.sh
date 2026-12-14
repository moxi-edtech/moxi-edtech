#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
pg="${PG17_BIN:-/usr/local/opt/postgresql@17/bin}"
tmp="$(mktemp -d /tmp/klasse-profile-hotfix.XXXXXX)"
cleanup(){ "$pg/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
"$pg/initdb" -D "$tmp/data" -A trust --no-locale >/dev/null
"$pg/pg_ctl" -D "$tmp/data" -l "$tmp/log" -o "-k $tmp -p 55489 -c listen_addresses=''" start >/dev/null
sql=("$pg/psql" -X -qAt -v ON_ERROR_STOP=1 -h "$tmp" -p 55489 -d postgres)
for fixture in school_daily_execution_fixture school_grade_progress_fixture school_grade_progress_writer_baseline; do
 "${sql[@]}" -f "$root/supabase/ops/tests/$fixture.sql"
done
for candidate in school_daily_execution_read school_grade_progress_read; do
 "${sql[@]}" -f "$root/supabase/ops/candidates/$candidate.sql"
done
"${sql[@]}" <<'SQL'
CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, escola_id uuid, nome text, deleted_at timestamptz);
INSERT INTO public.profiles SELECT id,escola_id,nome,NULL FROM public.professores;
UPDATE public.professores SET profile_id=id;
ALTER TABLE public.professores ADD FOREIGN KEY(profile_id) REFERENCES public.profiles(user_id);
ALTER TABLE public.professores DROP COLUMN nome;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON public.profiles FOR SELECT TO authenticated USING(escola_id=public.current_tenant_escola_id());
GRANT SELECT ON public.profiles TO authenticated;
SQL
"${sql[@]}" -f "$root/supabase/ops/candidates/production_academic_readers_profile_hotfix.sql"
"${sql[@]}" <<'SQL'
SET ROLE authenticated;
SET test.uid='10000000-0000-4000-8000-000000000009'; SET test.school='10000000-0000-4000-8000-000000000001';
SET test.role='admin'; SET test.live='yes'; SET test.polo='yes'; SET test.cap='yes'; SET test.scope='yes';
SELECT public.assert_true((public.school_grade_progress_v1(fid(1),fid(2),fid(41),'Professor de teste')->>'total')::int=1,'canonical name search');
SELECT public.assert_true((public.school_grade_progress_v1(fid(1),fid(2),fid(41))->'items'->0->>'professor_nome')='Professor de teste','canonical name in grades');
SELECT public.assert_true(EXISTS(SELECT 1 FROM jsonb_array_elements(public.school_daily_execution_v1(fid(1),fid(2),today_luanda())->'items') i WHERE i->>'professor_nome'='Professor de teste'),'canonical name in daily execution');
SELECT public.reject($$SELECT public.school_daily_execution_v1(fid(91),fid(92),today_luanda())$$,'42501');
SELECT public.reject($$SELECT public.school_grade_progress_v1(fid(91),fid(92),fid(141))$$,'42501');
RESET ROLE;
UPDATE public.profiles SET deleted_at=now() WHERE user_id=fid(9);
SET ROLE authenticated;
SELECT public.assert_true((public.school_grade_progress_v1(fid(1),fid(2),fid(41))->'items'->0->'professor_nome')='null'::jsonb,'deleted profile suppressed without removing offering');
SELECT public.assert_true((public.school_grade_progress_v1(fid(1),fid(2),fid(41),'Professor de teste')->>'total')::int=0,'deleted profile not searchable');
SQL
echo 'PASS: production-shape teacher FK, readers and name search, deleted profile, tenant isolation'
