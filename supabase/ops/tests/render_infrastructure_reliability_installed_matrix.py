from pathlib import Path
root = Path(__file__).resolve().parents[2]
migration = (root / "migrations/20280128000300_dashboard_rls_statement_scope.sql").read_text().strip()
assert migration.startswith("BEGIN;") and migration.endswith("COMMIT;")
test = (root / "ops/tests/infrastructure_reliability_installed_matrix.sql").read_text()
marker = "-- @INCREMENTAL_MIGRATION@"
assert test.count(marker) == 1
print(test.replace(marker, migration[len("BEGIN;"):-len("COMMIT;")]))
