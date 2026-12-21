"""Mechanics test for supabase/ops/candidates/horario_business_errors_pt409_v1.sql.

Extracts the exact pg_temp.p0_1_swap_errcode helper from the candidate and runs it
against synthetic functions (trigger guard, grants, ERRCODE spacing variants):
md5 and count guards abort without changes; the patch yields PT409 with unchanged
messages, keeps the trigger and grants, and leaves no 40001.

It does not validate the production definitions (only their md5 is pinned).
Run against a disposable, empty PostgreSQL only; it creates roles and schemas:
    KLASSE_DISPOSABLE_PG="-h /tmp -p 5432 -U postgres -d postgres" \
      python3 -m unittest supabase/ops/tests/test_horario_business_errors_pt409.py
"""
import os
import re
import shlex
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CANDIDATE = ROOT / "supabase/ops/candidates/horario_business_errors_pt409_v1.sql"
TEMPLATE = r"""\set ON_ERROR_STOP on
CREATE ROLE authenticated NOLOGIN; CREATE ROLE anon NOLOGIN;
CREATE SCHEMA internal;
CREATE TABLE public.quadro(id int);
-- synthetic trigger guard (like horario_active_slot_reference_guard)
CREATE FUNCTION internal.guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.id < 0 THEN RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='40001'; END IF; RETURN NEW; END $$;
CREATE TRIGGER trg_guard BEFORE INSERT ON public.quadro FOR EACH ROW EXECUTE FUNCTION internal.guard();
-- synthetic writer with spacing variants
CREATE FUNCTION public.writer(p int) RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF p = 1 THEN RAISE EXCEPTION 'HORARIO_STALE: x' USING ERRCODE = '40001'; END IF;
  IF p = 2 THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001', HINT='h'; END IF;
  RETURN p; END $$;
REVOKE ALL ON FUNCTION public.writer(int) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.writer(int) TO authenticated;

BEGIN;
__HELPER__
-- negative 1: md5 mismatch aborts
DO $t$ BEGIN
  BEGIN PERFORM pg_temp.p0_1_swap_errcode('public.writer(integer)', 'deadbeef', 2);
    RAISE EXCEPTION 'expected md5 guard'; EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'P0-1:%changed since the audit%' THEN RAISE; END IF; END;
  -- negative 2: wrong count aborts
  BEGIN PERFORM pg_temp.p0_1_swap_errcode('public.writer(integer)', (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.writer(integer)'::regprocedure), 3);
    RAISE EXCEPTION 'expected count guard'; EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'P0-1:%expected 3%' THEN RAISE; END IF; END;
  IF (SELECT prosrc FROM pg_proc WHERE oid='public.writer(integer)'::regprocedure) !~ '40001' THEN RAISE EXCEPTION 'negative case changed source'; END IF;
END $t$;
-- positive: patch both
SELECT pg_temp.p0_1_swap_errcode(sig, (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure(sig)), n)
FROM (VALUES ('internal.guard()',1),('public.writer(integer)',2)) v(sig,n);
COMMIT;

DO $t$ DECLARE st text; BEGIN
  -- writer raises PT409, messages unchanged
  BEGIN PERFORM public.writer(1); EXCEPTION WHEN OTHERS THEN st := SQLSTATE;
    IF st <> 'PT409' OR SQLERRM <> 'HORARIO_STALE: x' THEN RAISE EXCEPTION 'writer 1 got % %', st, SQLERRM; END IF; END;
  BEGIN PERFORM public.writer(2); EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> 'PT409' OR SQLERRM <> 'HORARIO_RETRY' THEN RAISE EXCEPTION 'writer 2 got % %', SQLSTATE, SQLERRM; END IF; END;
  -- trigger still attached and now raises PT409
  BEGIN INSERT INTO public.quadro VALUES (-1); RAISE EXCEPTION 'trigger lost'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
  -- grants preserved
  IF has_function_privilege('anon','public.writer(integer)','EXECUTE') OR NOT has_function_privilege('authenticated','public.writer(integer)','EXECUTE')
  THEN RAISE EXCEPTION 'grants changed'; END IF;
  -- genuine serialization failure keeps 40001 (not raised by patched statements)
  IF (SELECT count(*) FROM pg_proc WHERE prosrc ~ '40001' AND pronamespace IN ('public'::regnamespace,'internal'::regnamespace)) <> 0
  THEN RAISE EXCEPTION 'residual 40001'; END IF;
  RAISE NOTICE 'P0-1 harness: all checks passed';
END $t$;
"""


@unittest.skipUnless(os.environ.get("KLASSE_DISPOSABLE_PG"), "set KLASSE_DISPOSABLE_PG to a disposable database")
class SwapErrcodeMechanics(unittest.TestCase):
    def test_helper_on_synthetic_functions(self):
        source = CANDIDATE.read_text(encoding="utf-8")
        helper = re.search(r"CREATE FUNCTION pg_temp\.p0_1_swap_errcode.*?\n\$fn\$;\n", source, re.S)
        self.assertIsNotNone(helper, "helper not found in candidate")
        sql = TEMPLATE.replace("__HELPER__", helper.group(0))
        args = ["psql", "-q", *shlex.split(os.environ["KLASSE_DISPOSABLE_PG"]), "-f", "-"]
        result = subprocess.run(args, input=sql, capture_output=True, text=True, timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("P0-1 harness: all checks passed", result.stderr)


if __name__ == "__main__":
    unittest.main()
