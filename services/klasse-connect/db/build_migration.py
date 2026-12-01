#!/usr/bin/env python3
"""Compile the reviewed SQL sources into one forward-only candidate migration.

Run only against a disposable checkout. The CLI creates the initial filename;
the final version follows the latest historical/staged dependency (including
the repository's future-dated historical ledger). No remote database access.
"""
from datetime import datetime, timedelta
from pathlib import Path
import hashlib
import json
import re
import subprocess
import sys

ROOT = Path("services/klasse-connect/db")
LEDGER = Path("supabase/migrations")
ORDER = [
    "gateway.sql", "queue.sql", "central.sql", "integrations.sql",
    "automations.sql", "operational_automations.sql", "candidate_consent.sql",
    "admission_automations.sql", "secretary_automations.sql",
    "scholarship_automations.sql", "renewal_automations.sql",
    "audience_automations.sql", "teacher_automations.sql", "observability.sql",
    "renewal_raa_parity.sql", "manual_communications.sql",
]
def digest(data):
    return hashlib.sha256(data).hexdigest()

def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: build_migration.py ARTIFACT_DIRECTORY (disposable checkout)")
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    before = set(LEDGER.glob("*.sql"))
    committed = [p for p in before if p.name.endswith("_klasse_connect_gateway.sql")]
    if len(committed) > 1:
        raise SystemExit("Multiple Connect migration candidates")
    # This already-published base is immutable. The audited role patch is a
    # successor, not a historical prerequisite of the original migration.
    successors = [p for p in before if p.name == "20280101000100_klasse_connect_admin_financeiro_access.sql" or p.name.endswith("_klasse_connect_school_provisioning.sql")]
    if successors and (not committed or any(p.name[:14] <= committed[0].name[:14] for p in successors)):
        raise SystemExit("Connect role migration must follow the committed base")
    all_versions = [p.name[:14] for p in before if re.fullmatch(r"[0-9]{14}_.+\.sql", p.name)]
    if len(all_versions) != len(set(all_versions)):
        raise SystemExit("Migration version collision")
    versions = [p.name[:14] for p in before if p not in committed and p not in successors and re.fullmatch(r"[0-9]{14}_.+\.sql", p.name)]
    if not versions:
        raise SystemExit("Missing historical ledger")
    if len(versions) != len(set(versions)):
        raise SystemExit("Historical collisions must be reconciled/staged first.")
    parts = ["-- Generated from reviewed KLASSE Connect sources; all pilot flags remain off.\nBEGIN;\nSET LOCAL lock_timeout='5s';\n"]
    manifest = []
    for name in ORDER:
        raw = (ROOT / name).read_bytes()
        lines = raw.decode("utf-8").splitlines(keepends=True)
        boundaries = [i for i, line in enumerate(lines) if re.fullmatch(r"(BEGIN|COMMIT);\s*", line, re.I)]
        if len(boundaries) != 2 or lines[boundaries[0]].strip().upper() != "BEGIN;" or lines[boundaries[1]].strip().upper() != "COMMIT;":
            raise SystemExit(f"Unexpected transaction boundaries in {name}")
        if any(line.strip() and not line.lstrip().startswith("--") for line in lines[boundaries[1]+1:]):
            raise SystemExit(f"SQL after final commit in {name}")
        body = "".join(line for i, line in enumerate(lines) if i not in boundaries)
        parts += [f"\n-- SOURCE: {name} SHA256 {digest(raw)}\n", body.rstrip(), "\n"]
        manifest.append({"file": name, "sha256": digest(raw)})
    parts.append("\nCOMMIT;\n")
    compiled = "".join(parts).encode()
    if committed:
        target = committed[0]
        # The already published base must retain its original version. New
        # migrations can follow it without being treated as its dependencies.
        if target.name != "20280101000000_klasse_connect_gateway.sql":
            raise SystemExit("Published Connect gateway migration version changed")
        if target.read_bytes() != compiled:
            raise SystemExit("Committed Connect migration diverges from reviewed sources")
    else:
        subprocess.run(["supabase", "migration", "new", "--help"], check=True, stdout=subprocess.DEVNULL)
        subprocess.run(["supabase", "migration", "new", "klasse_connect_gateway"], check=True)
        new = set(LEDGER.glob("*.sql")) - before
        if len(new) != 1:
            raise SystemExit("Expected exactly one CLI-generated migration")
        # Some legacy versions encode non-clock suffixes. Move to the next valid UTC day.
        version = (datetime.strptime(max(versions)[:8], "%Y%m%d") + timedelta(days=1)).strftime("%Y%m%d") + "000000"
        target = LEDGER / f"{version}_klasse_connect_gateway.sql"
        if target.exists() and target not in new:
            raise SystemExit("Version collision")
        generated = new.pop()
        if generated != target:
            generated.rename(target)
        target.write_bytes(compiled)
    (out / target.name).write_bytes(compiled)
    (out / "manifest.json").write_text(json.dumps({"migration": target.name, "sha256": digest(compiled), "sources": manifest}, indent=2) + "\n")
    print(f"CONNECT_MIGRATION {target.name} SHA256 {digest(compiled)}")

if __name__ == "__main__":
    main()
