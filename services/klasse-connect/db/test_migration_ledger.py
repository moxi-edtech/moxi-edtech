"""Published Connect ledger regression tests (no database or CLI required)."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from migration_ledger import GATEWAY, ROLE, PROVISIONING, CENTRAL_POLICY, PUBLISHED, digest, verify_published

ROOT = Path(__file__).resolve().parents[3]
LEDGER = ROOT / "supabase/migrations"
SCRIPTS = Path(__file__).resolve().parent


class PublishedLedgerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.ledger = Path(self.tmp.name)
        (self.ledger / "20271231000000_historical_fixture.sql").write_text("SELECT 1;\n")
        for name in PUBLISHED:
            shutil.copyfile(LEDGER / name, self.ledger / name)

    def verify_both(self):
        self.assertEqual(verify_published(self.ledger, GATEWAY).name, GATEWAY)
        self.assertEqual(verify_published(self.ledger, PROVISIONING).name, PROVISIONING)
        self.assertEqual(verify_published(self.ledger, CENTRAL_POLICY).name, CENTRAL_POLICY)

    def test_published_chain_and_multiple_unrelated_successors(self):
        self.verify_both()
        for name in ["20280103000000_atomic_enrollment_tuition_sync.sql", "20280105000000_another_feature.sql", "20300101000000_future_feature.sql"]:
            (self.ledger / name).write_text("SELECT 1;\n")
        self.verify_both()

    def test_duplicate_version_including_published_or_future_version(self):
        for name in ["20280101000000_other.sql", "20280102000000_other.sql"]:
            path = self.ledger / name
            path.write_text("SELECT 1;\n")
            with self.assertRaisesRegex(SystemExit, "version collision"):
                verify_published(self.ledger, PROVISIONING)
            path.unlink()
        (self.ledger / "20300101000000_a.sql").write_text("SELECT 1;\n")
        (self.ledger / "20300101000000_b.sql").write_text("SELECT 1;\n")
        with self.assertRaisesRegex(SystemExit, "version collision"):
            verify_published(self.ledger, GATEWAY)

    def test_missing_predecessor_or_published_target_never_regenerated(self):
        for name in [GATEWAY, ROLE, PROVISIONING, CENTRAL_POLICY]:
            path = self.ledger / name
            raw = path.read_bytes()
            path.unlink()
            with self.assertRaisesRegex(SystemExit, "Missing published"):
                verify_published(self.ledger, CENTRAL_POLICY)
            path.write_bytes(raw)

    def test_renamed_or_duplicated_published_version(self):
        for name in [GATEWAY, ROLE, PROVISIONING, CENTRAL_POLICY]:
            path = self.ledger / ("20310101000000_" + name[15:])
            shutil.copyfile(self.ledger / name, path)
            with self.assertRaisesRegex(SystemExit, "renamed or duplicated"):
                verify_published(self.ledger, PROVISIONING)
            path.unlink()

    def test_digest_drift_in_any_published_file_is_rejected(self):
        for name in PUBLISHED:
            path = self.ledger / name
            raw = path.read_bytes()
            path.write_bytes(raw + b"\n-- tampered\n")
            with self.assertRaisesRegex(SystemExit, "digest mismatch"):
                verify_published(self.ledger, CENTRAL_POLICY)
            path.write_bytes(raw)

    def test_export_real_sources_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as out:
            for script, name in [("build_migration.py", GATEWAY), ("build_provisioning_migration.py", PROVISIONING), ("build_central_policy_migration.py", CENTRAL_POLICY)]:
                subprocess.run([sys.executable, str(SCRIPTS / script), out], cwd=ROOT, check=True)
                exported = Path(out) / name
                self.assertEqual(exported.read_bytes(), (LEDGER / name).read_bytes())
                self.assertEqual(digest(exported.read_bytes()), PUBLISHED[name])


if __name__ == "__main__":
    unittest.main()
