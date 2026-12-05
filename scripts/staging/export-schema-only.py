#!/usr/bin/env python3
"""Export PostgreSQL structure only for a reviewed KLASSE staging restore.

No writes to either database, no production rows, and no credentials in command
arguments or stdout. Archives may contain sensitive function definitions; keep
them outside the repository. This script does not restore or execute the dump.
"""
import argparse
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import unquote, urlsplit, parse_qsl

PRODUCTION = "wjtifcpxxxotsbmvbgoq"
STAGING = "hjmcxqchhqrjxdwrootk"
APPLICATION = (
    "public", "cc_security", "financeiro", "internal", "klasse_auth_security",
    "klasse_connect_private", "klasse_presence_private", "klasse_private", "provas_private",
)
MANAGED = ("auth", "storage", "realtime")

def connection_env(url, expected_ref):
    u = urlsplit(url)
    host = u.hostname or ""
    user = unquote(u.username or "")
    password = unquote(u.password or "")
    if u.scheme not in ("postgresql", "postgres") or u.port != 5432 or u.fragment:
        raise ValueError("Require a PostgreSQL session/direct URI on port 5432.")
    if u.path != "/postgres" or not password:
        raise ValueError("Require the postgres database and a password.")
    if host == f"db.{expected_ref}.supabase.co":
        valid = user == "postgres"
    else:
        valid = bool(re.fullmatch(r"[a-z0-9-]+\.pooler\.supabase\.com", host)) and user == f"postgres.{expected_ref}"
    if not valid:
        raise ValueError("Connection does not match the expected Supabase project.")
    # Reject URI overrides such as host, user, options, service, target_session_attrs.
    query = parse_qsl(u.query, keep_blank_values=True)
    if any(k != "sslmode" or v not in ("require", "verify-ca", "verify-full") for k, v in query):
        raise ValueError("Unsupported connection URI parameters.")
    env = {k:v for k,v in os.environ.items() if not k.startswith("PG")}
    env.update(PGHOST=host, PGPORT="5432", PGUSER=user, PGPASSWORD=password,
               PGDATABASE="postgres", PGSSLMODE="verify-full",
               PGSSLROOTCERT=os.environ.get("KLASSE_SCHEMA_SSLROOTCERT", "system"),
               PGCONNECT_TIMEOUT="10", PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=120000")
    return env

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True, choices=("production", "staging"))
    parser.add_argument("--pg-bin", default="", help="Directory containing pg_dump and pg_restore >=17")
    parser.add_argument("--check-only", action="store_true", help="Validate URI and tools without connecting")
    args = parser.parse_args()
    name, ref = ("KLASSE_SCHEMA_SOURCE_URL", PRODUCTION) if args.project == "production" else ("KLASSE_SCHEMA_TARGET_URL", STAGING)
    try:
        env = connection_env(os.environ.get(name, ""), ref)
    except (ValueError, TypeError):
        parser.error("Missing or invalid project-specific connection. Refusing to connect.")
    def tool(binary):
        candidate = str(Path(args.pg_bin) / binary) if args.pg_bin else shutil.which(binary)
        if not candidate:
            parser.error("PostgreSQL 17+ client tools are required.")
        version = subprocess.check_output([candidate, "--version"], text=True)
        match = re.search(r"\(PostgreSQL\) (\d+)", version)
        if not match or int(match.group(1)) < 17:
            parser.error("PostgreSQL 17+ client tools are required.")
        return candidate
    dump, restore = tool("pg_dump"), tool("pg_restore")
    if args.check_only:
        print("Project identity and client tools verified. No connection opened.")
        return
    os.umask(0o077)
    folder = Path(tempfile.mkdtemp(prefix=f"klasse-schema-{args.project}-", dir="/tmp"))
    for label, schemas in (("application", APPLICATION), ("managed-review-only", MANAGED)):
        archive = folder / (label + ".dump")
        cmd = [dump, "--schema-only", "--format=custom", "--no-password", "--lock-wait-timeout=5s",
               "--file", str(archive)]
        for schema in schemas:
            cmd.extend(["--schema", schema])
        # Preserve owners and grants for review; do not silently strip them.
        subprocess.run(cmd, env=env, check=True, capture_output=True)
        subprocess.run([restore, "--list", "--file", str(folder / (label + ".toc")), str(archive)],
                       check=True, capture_output=True)
        subprocess.run([restore, "--schema-only", "--file", str(folder / (label + ".sql")), str(archive)],
                       check=True, capture_output=True)
    print(f"Private schema-only archives and review files: {folder}")
    print("Review extensions, ownership/grants, managed schema differences, external callbacks and materialized views before restoring. Do not import managed-review-only wholesale.")
    print("No restore performed.")
if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError:
        raise SystemExit("Schema export failed; inspect local connection and permissions. No error details or credentials printed.")
