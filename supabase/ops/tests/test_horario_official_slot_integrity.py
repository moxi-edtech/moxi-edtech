"""Behaviour test for supabase/ops/candidates/horario_official_slot_integrity_v1.sql.

Installs the exact candidate on minimal synthetic timetable tables and checks:
retiring a slot used by a published version fails at COMMIT (PT409) and changes
nothing; retiring and republishing in one transaction succeeds; archived history
may keep retired slots; publishing a draft with a retired slot fails; another
school is unaffected; the installer refuses when the invariant is already broken.

It does not validate production tables or writers. Run only against a
disposable, empty PostgreSQL (it drops and creates objects):
    KLASSE_DISPOSABLE_PG="-h /tmp -p 5432 -U postgres -d postgres" \\
      python3 -m unittest supabase/ops/tests/test_horario_official_slot_integrity.py
"""
import os
import shlex
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CANDIDATE = ROOT / "supabase/ops/candidates/horario_official_slot_integrity_v1.sql"
S, T = "00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"
SLOT1, SLOT2, SLOT_T = ("00000000-0000-4000-8000-0000000000%s" % n for n in ("11", "12", "21"))
V0, V1, V2, D, VT = ("00000000-0000-4000-8000-0000000000%s" % n for n in ("30", "31", "32", "33", "34"))
TURMA = "00000000-0000-4000-8000-000000000040"

SCHEMA = f"""
DROP SCHEMA IF EXISTS internal CASCADE; CREATE SCHEMA internal;
DROP TABLE IF EXISTS public.quadro_horarios, public.horario_versoes, public.horario_slots;
DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $r$;
CREATE TABLE public.horario_slots(id uuid PRIMARY KEY, escola_id uuid NOT NULL, retired_at timestamptz, predecessor_id uuid);
CREATE TABLE public.horario_versoes(id uuid PRIMARY KEY, escola_id uuid NOT NULL, turma_id uuid, status text NOT NULL);
CREATE TABLE public.quadro_horarios(id serial PRIMARY KEY, escola_id uuid NOT NULL, turma_id uuid NOT NULL, slot_id uuid NOT NULL, versao_id uuid NOT NULL);
INSERT INTO public.horario_slots(id, escola_id) VALUES ('{SLOT1}','{S}'), ('{SLOT_T}','{T}');
INSERT INTO public.horario_versoes VALUES ('{V0}','{S}','{TURMA}','arquivada'), ('{V1}','{S}','{TURMA}','publicada'),
  ('{D}','{S}','{TURMA}','draft'), ('{VT}','{T}','{TURMA}','publicada');
INSERT INTO public.quadro_horarios(escola_id, turma_id, slot_id, versao_id) VALUES
  ('{S}','{TURMA}','{SLOT1}','{V0}'), ('{S}','{TURMA}','{SLOT1}','{V1}'), ('{S}','{TURMA}','{SLOT1}','{D}');
"""


@unittest.skipUnless(os.environ.get("KLASSE_DISPOSABLE_PG"), "set KLASSE_DISPOSABLE_PG to a disposable database")
class OfficialSlotIntegrity(unittest.TestCase):
    def psql(self, sql, file=None):
        args = ["psql", "-q", "-X", "-v", "ON_ERROR_STOP=1", *shlex.split(os.environ["KLASSE_DISPOSABLE_PG"])]
        args += ["-f", str(file)] if file else ["-c", sql]
        return subprocess.run(args, capture_output=True, text=True, timeout=120)

    def scalar(self, sql):
        result = subprocess.run(["psql", "-q", "-X", "-t", "-A", *shlex.split(os.environ["KLASSE_DISPOSABLE_PG"]), "-c", sql],
                                capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout.strip()

    def install(self):
        self.assertEqual(self.psql(SCHEMA).returncode, 0)
        result = self.psql(None, CANDIDATE)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_retire_used_by_published_fails_at_commit_and_changes_nothing(self):
        self.install()
        result = self.psql(f"BEGIN; UPDATE public.horario_slots SET retired_at=now() WHERE id='{SLOT1}'; "
                           "SELECT 'still-open'; COMMIT;")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("HORARIO_OFFICIAL_RETIRED_SLOT", result.stderr)
        self.assertEqual(self.scalar(f"SELECT retired_at IS NULL FROM public.horario_slots WHERE id='{SLOT1}'"), "t")

    def test_error_is_pt409(self):
        self.install()
        sql = (f"DO $t$ BEGIN UPDATE public.horario_slots SET retired_at=now() WHERE id='{SLOT1}'; "
               "SET CONSTRAINTS ALL IMMEDIATE; RAISE EXCEPTION 'no error'; "
               "EXCEPTION WHEN SQLSTATE 'PT409' THEN IF SQLERRM <> 'HORARIO_OFFICIAL_RETIRED_SLOT' THEN RAISE; END IF; END $t$;")
        result = self.psql(sql)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_retire_and_republish_in_same_transaction_succeeds(self):
        self.install()
        result = self.psql(
            f"BEGIN; UPDATE public.horario_slots SET retired_at=now() WHERE id='{SLOT1}'; "
            f"INSERT INTO public.horario_slots(id, escola_id, predecessor_id) VALUES ('{SLOT2}','{S}','{SLOT1}'); "
            f"UPDATE public.horario_versoes SET status='arquivada' WHERE id='{V1}'; "
            f"INSERT INTO public.horario_versoes VALUES ('{V2}','{S}','{TURMA}','publicada'); "
            f"INSERT INTO public.quadro_horarios(escola_id, turma_id, slot_id, versao_id) VALUES ('{S}','{TURMA}','{SLOT2}','{V2}'); "
            "COMMIT;")
        self.assertEqual(result.returncode, 0, result.stderr)
        # archived history keeps the retired slot untouched
        self.assertEqual(self.scalar(f"SELECT count(*) FROM public.quadro_horarios WHERE versao_id IN ('{V0}','{V1}') AND slot_id='{SLOT1}'"), "2")

    def test_publishing_draft_with_retired_slot_fails(self):
        self.install()
        ok = self.psql(
            f"BEGIN; UPDATE public.horario_slots SET retired_at=now() WHERE id='{SLOT1}'; "
            f"UPDATE public.horario_versoes SET status='arquivada' WHERE id='{V1}'; COMMIT;")
        self.assertEqual(ok.returncode, 0, ok.stderr)
        result = self.psql(f"UPDATE public.horario_versoes SET status='publicada' WHERE id='{D}';")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("HORARIO_OFFICIAL_RETIRED_SLOT", result.stderr)
        self.assertEqual(self.scalar(f"SELECT status FROM public.horario_versoes WHERE id='{D}'"), "draft")

    def test_other_school_unaffected(self):
        self.install()
        result = self.psql(f"UPDATE public.horario_slots SET retired_at=now() WHERE id='{SLOT_T}';")
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_installer_refuses_concurrent_writer_without_partial_install(self):
        self.assertEqual(self.psql(SCHEMA).returncode, 0)
        args = ["psql", "-q", "-X", "-v", "ON_ERROR_STOP=1",
                *shlex.split(os.environ["KLASSE_DISPOSABLE_PG"])]
        writer = subprocess.Popen(
            args + ["-c", "BEGIN; LOCK TABLE public.quadro_horarios IN ROW EXCLUSIVE MODE; SELECT pg_sleep(8); ROLLBACK;"],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            # Observe the independent writer's lock, not an assumed delay.
            import time
            for _ in range(50):
                locked = self.scalar("SELECT EXISTS (SELECT 1 FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND relation='public.quadro_horarios'::regclass AND mode='RowExclusiveLock' AND granted)")
                if locked == "t":
                    break
                if writer.poll() is not None:
                    self.fail("writer ended early: " + writer.communicate()[1])
                time.sleep(.1)
            else:
                self.fail("writer did not obtain its lock")
            result = self.psql(None, CANDIDATE)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("could not obtain lock", result.stderr)
            self.assertEqual(self.scalar("SELECT to_regprocedure('internal.horario_official_slot_integrity_check()') IS NULL"), "t")
        finally:
            _, stderr = writer.communicate(timeout=30)
            self.assertEqual(writer.returncode, 0, stderr)
        self.assertEqual(self.psql(None, CANDIDATE).returncode, 0)

    def test_installer_refuses_when_invariant_already_broken(self):
        self.assertEqual(self.psql(SCHEMA).returncode, 0)
        self.assertEqual(self.psql(f"UPDATE public.horario_slots SET retired_at=now() WHERE id='{SLOT1}';").returncode, 0)
        result = self.psql(None, CANDIDATE)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("reconcile first", result.stderr)
        self.assertEqual(self.scalar("SELECT to_regprocedure('internal.horario_official_slot_integrity_check()') IS NULL"), "t")


if __name__ == "__main__":
    unittest.main()
