import unittest
from pathlib import Path
from render_dashboard_canonical import CANONICAL, MARKER, ROOT, render_test, unwrap_transaction


class CanonicalRendererTest(unittest.TestCase):
    def test_preserves_comments_and_nested_function(self):
        source = "-- heading\n\nBEGIN;\nCREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $$\nBEGIN\n NULL;\nEND;\n$$;\nCOMMIT;\n"
        self.assertEqual(unwrap_transaction(source), "-- heading\n\n" + source.split("BEGIN;\n", 1)[1].rsplit("COMMIT;", 1)[0])

    def test_rejects_missing_outer_transaction(self):
        for source in ("SELECT 1;\nCOMMIT;", "BEGIN;\nSELECT 1;", "BEGIN;\nSELECT 1;\nCOMMIT;\nSELECT 2;"):
            with self.subTest(source=source), self.assertRaises(ValueError):
                unwrap_transaction(source)

    def test_both_actual_templates_keep_rollback(self):
        raw = CANONICAL.read_bytes()
        body = unwrap_transaction(raw.decode())
        for name in ("dashboard_rls_statement_scope.sql", "infrastructure_reliability_installed_matrix.sql"):
            with self.subTest(name=name):
                template = (ROOT / "ops/tests" / name).read_text()
                rendered = render_test(template, raw)
                self.assertEqual(rendered, template.replace(MARKER, body))
                self.assertEqual(rendered.count("\nBEGIN;\n"), 1)
                self.assertNotIn("\nCOMMIT;", rendered)
                self.assertIn("\nROLLBACK;", rendered)
                self.assertIn("CREATE FUNCTION public.klasse_dashboard_core_v1", rendered)
                self.assertIn("CREATE INDEX idx_mensalidades_school_year_operational_v1", rendered)

    def test_rejects_checksum_drift(self):
        with self.assertRaises(ValueError):
            render_test(MARKER, CANONICAL.read_bytes() + b"\n-- drift")

    def test_rejects_invalid_marker_count(self):
        for template in ("", MARKER + "\n" + MARKER):
            with self.subTest(template=template), self.assertRaises(ValueError):
                render_test(template, CANONICAL.read_bytes())


if __name__ == "__main__":
    unittest.main()
