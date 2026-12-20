"""Build the incremental identity release; never replay or apply a migration here."""
from pathlib import Path
from datetime import datetime, timedelta
import hashlib
import re
import subprocess

ROOT = Path("supabase")
MIGRATIONS = ROOT / "migrations"
CANDIDATES = ROOT / "migration_candidates"
NAME = "student_integrity_canonical"
# Cron activation and academic ownership transfer are separate release gates.
ORDER = (
    "student_identity_rpc_integration.sql",
    "student_identity_guard.sql",
    "student_identity_review.sql",
    "student_integrity_engine.sql",
    "student_integrity_atomic_edit.sql",
    "student_integrity_evidence.sql",
    "student_integrity_auth.sql",
    "student_integrity_outbox_ownership.sql",
    "student_integrity_financial_diagnosis.sql",
)

def compile_sql():
    pieces = [
        "-- Incremental release: #518 on top of #525; generated, do not hand-edit.\n",
        "BEGIN;\nSET LOCAL lock_timeout = '5s';\n",
    ]
    for name in ORDER:
        lines = (CANDIDATES / name).read_text(encoding="utf-8").splitlines(keepends=True)
        starts = [i for i, line in enumerate(lines) if line.rstrip() == "BEGIN;"]
        ends = [i for i, line in enumerate(lines) if line.rstrip() == "COMMIT;"]
        # The candidates have exactly one unindented transaction envelope. Do
        # not strip PL/pgSQL BEGIN/END or any nested body text.
        assert len(starts) == len(ends) == 1 and starts[0] < ends[0], name
        assert not any(line.strip() and not line.lstrip().startswith("--") for line in lines[:starts[0]]), name
        assert not any(line.strip() for line in lines[ends[0] + 1:]), name
        pieces += ["\n-- Source: " + name + "\n", "".join(lines[:starts[0]] + lines[starts[0] + 1:ends[0]])]
    pieces.append("\nCOMMIT;\n")
    return "".join(pieces).encode("utf-8")

def main():
    sql = compile_sql()
    before = set(MIGRATIONS.glob("*.sql"))
    existing = [p for p in before if p.name.endswith("_" + NAME + ".sql")]
    if existing:
        assert len(existing) == 1, "multiple release migrations"
        target = existing[0]
        assert target.read_bytes() == sql, "committed migration differs from candidate compiler"
    else:
        versions = [p.name[:14] for p in before if re.fullmatch(r"\d{14}_.+\.sql", p.name)]
        assert versions
        subprocess.run(["supabase", "migration", "new", NAME], check=True)
        generated, = set(MIGRATIONS.glob("*.sql")) - before
        version = (datetime.strptime(max(versions)[:8], "%Y%m%d") + timedelta(days=1)).strftime("%Y%m%d") + "000000"
        target = MIGRATIONS / (version + "_" + NAME + ".sql")
        assert not target.exists()
        generated.rename(target)
        target.write_bytes(sql)
    out = Path("/tmp/student-integrity-migration")
    out.mkdir(exist_ok=True)
    (out / target.name).write_bytes(sql)
    print("FORMAL_CANDIDATE", target.name, "SHA256", hashlib.sha256(sql).hexdigest())

if __name__ == "__main__":
    main()
