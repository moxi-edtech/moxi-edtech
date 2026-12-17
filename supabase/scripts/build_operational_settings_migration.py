"""Generate one forward-only migration from the four reviewed SQL candidates."""
from datetime import datetime, timedelta
from pathlib import Path
import hashlib
import re
import subprocess

ROOT = Path("supabase")
MIGRATIONS = ROOT / "migrations"
CANDIDATES = ROOT / "ops/candidates"
NAME = "operational_school_settings"
ORDER = ("family_suggestions", "family_batch", "intake", "admin_exception")

def compile_sql():
    parts = ["-- Incremental release: operational settings (#633). Generated; do not hand-edit.\n", "BEGIN;\nSET LOCAL lock_timeout = '5s';\n"]
    for suffix in ORDER:
        name = f"operational_settings_{suffix}.sql"
        lines = (CANDIDATES / name).read_text(encoding="utf-8").splitlines(keepends=True)
        starts = [i for i, line in enumerate(lines) if line.strip() == "BEGIN;"]
        ends = [i for i, line in enumerate(lines) if line.strip() == "COMMIT;"]
        assert len(starts) == len(ends) == 1 and starts[0] < ends[0], name
        assert not any(line.strip() and not line.lstrip().startswith("--") for line in lines[:starts[0]]), name
        assert not any(line.strip() for line in lines[ends[0]+1:]), name
        parts += ["\n-- Source: " + name + "\n", "".join(lines[:starts[0]] + lines[starts[0]+1:ends[0]])]
    parts.append("\nCOMMIT;\n")
    return "".join(parts).encode("utf-8")

def main():
    sql = compile_sql()
    before = set(MIGRATIONS.glob("*.sql"))
    existing = [p for p in before if p.name.endswith("_" + NAME + ".sql")]
    if existing:
        assert len(existing) == 1
        target = existing[0]
        assert target.read_bytes() == sql, "committed migration differs from reviewed candidates"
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
    print("FORMAL_CANDIDATE", target.name, "SHA256", hashlib.sha256(sql).hexdigest())
    print("No database connected; no historical replay.")

if __name__ == "__main__":
    main()
