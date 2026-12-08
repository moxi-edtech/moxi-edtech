"""Embed the immutable canonical migration in a disposable rollback test."""
import hashlib
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CANONICAL = ROOT / "migrations/20280127000600_dashboard_scoped_reads.sql"
SHA256 = "9256fdfb631a3b6831b086413ec20ef8a20bc6939e829f4100746dcdc6ed949a"
MARKER = "-- @INCREMENTAL_MIGRATION@"


def unwrap_transaction(sql: str) -> str:
    # The canonical SQL has a leading line comment before BEGIN.
    # Match only the outer transaction, never a PL/pgSQL BEGIN/END.
    start = re.match(r"\A(?:[ \t]*--[^\r\n]*(?:\r?\n)|[ \t]*\r?\n)*[ \t]*BEGIN;[ \t]*\r?\n", sql)
    end = re.search(r"(?m)^[ \t]*COMMIT;[ \t]*(?:\r?\n)?[ \t\r\n]*\Z", sql)
    if start is None or end is None or end.start() < start.end():
        raise ValueError("Expected one canonical outer BEGIN/COMMIT")
    return sql[:start.start()] + sql[:start.group().rfind("BEGIN;")] + sql[start.end():end.start()]


def render_test(template: str, raw: bytes) -> str:
    if hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError("Canonical migration checksum changed")
    if template.count(MARKER) != 1:
        raise ValueError("Expected exactly one migration marker")
    return template.replace(MARKER, unwrap_transaction(raw.decode("utf-8")))


def render_file(name: str) -> str:
    return render_test((ROOT / "ops/tests" / name).read_text(), CANONICAL.read_bytes())
