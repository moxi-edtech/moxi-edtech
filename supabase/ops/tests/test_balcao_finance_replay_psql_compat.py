import hashlib
import tempfile
import unittest
from pathlib import Path

from balcao_finance_replay_psql_compat import DIGESTS, PAYMENT, TUITION, AUDIT, AUDIT_DIGEST, adapt, adapt_audit, PROFILE_DIGESTS, adapt_profile_return, stage

ROOT = Path(__file__).resolve().parents[2] / "migrations"


class HistoricalPsqlCompat(unittest.TestCase):
    def test_audited_sources_and_functions_unchanged(self):
        for name, digest in DIGESTS.items():
            raw = (ROOT / name).read_bytes()
            self.assertEqual(hashlib.sha256(raw).hexdigest(), digest)
            result = adapt(name, raw).decode()
            original = raw.decode()
            begin, end = "CREATE OR REPLACE FUNCTION public.", "$function$;"
            self.assertEqual(original[original.index(begin):original.index(end)+len(end)],
                             result[result.index(begin):result.index(end)+len(end)])
            self.assertFalse(any(line.lstrip().startswith("\\") for line in result.splitlines()))
            self.assertIn("CI_REPLAY_REAL_HISTORICAL_COHORT_PRESENT", result)
            self.assertIn("soma", result)

    def test_drift_fails_before_any_staged_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in DIGESTS:
                (root / name).write_bytes((ROOT / name).read_bytes())
            original = (root / PAYMENT).read_bytes()
            (root / TUITION).write_bytes((root / TUITION).read_bytes() + b"\n-- unexpected change")
            with self.assertRaises(RuntimeError):
                stage(root)
            self.assertEqual((root / PAYMENT).read_bytes(), original)

    def test_absence_checks_not_false_positive(self):
        p = adapt(PAYMENT, (ROOT / PAYMENT).read_bytes()).decode()
        t = adapt(TUITION, (ROOT / TUITION).read_bytes()).decode()
        self.assertIn("CI: missing fee contract failed", p)
        self.assertIn("public.registrar_pagamento(missing_id, 'cash'::text, NULL::text, NULL::numeric, NULL::date)", p)
        self.assertNotIn("public.registrar_pagamento(missing_id, 'cash');", p)
        self.assertIn("IS DISTINCT FROM 'false'", p)
        self.assertIn("status IS DISTINCT FROM 'pago'", p)
        self.assertEqual(t.count("IF (v_res->>'geradas')::int IS DISTINCT FROM 0"), 2)
        self.assertEqual(t.count("IF (v_res->>'sem_preco')::int IS DISTINCT FROM 0"), 2)
        self.assertIn("POS-COMMIT FALHOU", t)
        self.assertIn("provas historicas com dados reais nao aplicaveis", t)


    def test_audit_escape_preserves_exact_filters(self):
        original = (ROOT / AUDIT).read_bytes()
        self.assertEqual(hashlib.sha256(original).hexdigest(), AUDIT_DIGEST)
        adapted = adapt_audit(original).decode()
        for expr in ("'!_bk!_%'", "'%!_archive'", "'%!_audit'"):
            self.assertIn(f"c.relname not like {expr} escape '!'", adapted)
        self.assertEqual(adapted.count("escape '!'"), 3)
        before = original.decode().split("do $$", 1)[0]
        self.assertEqual(adapted.split("do $$", 1)[0], before)
        with self.assertRaises(RuntimeError):
            adapt_audit(original + b"\n-- drift")


    def test_profile_return_transitions_preserve_original_definitions(self):
        for name, digest in PROFILE_DIGESTS.items():
            original = (ROOT / name).read_bytes()
            self.assertEqual(hashlib.sha256(original).hexdigest(), digest)
            staged = adapt_profile_return(name, original).decode()
            self.assertIn("CI_PROFILE_DEPENDENCY_REQUIRES_REVIEW", staged)
            self.assertIn("DROP FUNCTION ' || signature || ' RESTRICT", staged)
            self.assertIn("new_acl IS DISTINCT FROM old_acl", staged)
            self.assertIn("new_owner IS DISTINCT FROM old_owner", staged)
            self.assertNotIn("DROP CASCADE", staged)
            definition = staged.split("EXECUTE $ci_authentic_profile_definition$",1)[1].split("$ci_authentic_profile_definition$;",1)[0]
            self.assertIn(definition, original.decode())
            with self.assertRaises(RuntimeError):
                adapt_profile_return(name, original + b"\n-- drift")


if __name__ == "__main__":
    unittest.main()
