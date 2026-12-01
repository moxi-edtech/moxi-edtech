#!/usr/bin/env python3
"""Verify and export the already-published Connect gateway migration.

Recompile the reviewed SQL sources and compare with the immutable ledger file.
Later independent migrations do not change this published version. No remote access.
"""
from pathlib import Path
import json
import re
import sys
from migration_ledger import GATEWAY, digest, verify_published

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
def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: build_migration.py ARTIFACT_DIRECTORY (disposable checkout)")
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    target = verify_published(LEDGER, GATEWAY)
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
    if target.read_bytes() != compiled:
        raise SystemExit("Committed Connect migration diverges from reviewed sources")
    (out / target.name).write_bytes(compiled)
    (out / "manifest.json").write_text(json.dumps({"migration": target.name, "sha256": digest(compiled), "sources": manifest}, indent=2) + "\n")
    print(f"CONNECT_MIGRATION {target.name} SHA256 {digest(compiled)}")

if __name__ == "__main__":
    main()
