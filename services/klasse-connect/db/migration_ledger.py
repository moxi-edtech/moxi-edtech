"""Shared verification of published, immutable Connect migrations.

A published migration has an exact version and digest. The global ledger may
grow after that version; subsequent unrelated migrations are not prerequisites.
Never regenerate a missing published migration under a new timestamp.
"""
from pathlib import Path
import hashlib
import re

GATEWAY = "20280101000000_klasse_connect_gateway.sql"
ROLE = "20280101000100_klasse_connect_admin_financeiro_access.sql"
PROVISIONING = "20280102000000_klasse_connect_school_provisioning.sql"
CENTRAL_POLICY = "20280104000000_klasse_connect_central_automation_policy.sql"
PUBLISHED = {
    CENTRAL_POLICY: "2d2a9a69cb7c4ef7c3dc71b81c510769788103aee75019457c8637458f43373c",
    GATEWAY: "12651991ba2932aa8bce3fcc0591093fb42329dfdabb2637ef45ea81d6671aba",
    ROLE: "884a71f15f94e40e10f2388ce842bd525e4edf74780c5856c64c796cf5cb64a4",
    PROVISIONING: "a9659f53d99d496f9936a6070904a8663cc90cfec5a7afb9c6d98815480025d6",
}
VERSION = re.compile(r"([0-9]{14})_(.+)\.sql")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify_published(ledger: Path, target_name: str) -> Path:
    """Verify the whole ledger's version uniqueness and the target's dependency prefix."""
    if target_name not in PUBLISHED:
        raise SystemExit("Unknown published Connect migration: " + target_name)
    versions = {}
    names = {}
    for path in sorted(ledger.glob("*.sql")):
        match = VERSION.fullmatch(path.name)
        if not match:
            continue  # Preserve the repository's existing treatment of non-versioned SQL.
        version, suffix = match.groups()
        if version in versions:
            raise SystemExit("Migration version collision: " + versions[version] + " / " + path.name)
        versions[version] = path.name
        names[path.name] = path
        # Reject another version of a published Connect migration even if its
        # timestamp is unique. New features use a distinct descriptive suffix.
        for published in PUBLISHED:
            if suffix == VERSION.fullmatch(published).group(2) and path.name != published:
                raise SystemExit("Published Connect migration renamed or duplicated: " + path.name)

    # This exact ordered chain is immutable. Only predecessors and the target
    # are required; a present published successor must also match its digest.
    for name, expected in PUBLISHED.items():
        if name[:14] <= target_name[:14] or name in names:
            if name not in names:
                raise SystemExit("Missing published Connect migration: " + name)
            if digest(names[name].read_bytes()) != expected:
                raise SystemExit("Published Connect migration digest mismatch: " + name)

    if not any(version < GATEWAY[:14] for version in versions):
        raise SystemExit("Missing historical ledger before Connect gateway")
    return names[target_name]
