import hashlib
import tempfile
import unittest
from pathlib import Path

from balcao_finance_replay_psql_compat import DIGESTS, PAYMENT, TUITION, adapt, stage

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


if __name__ == "__main__":
    unittest.main()
