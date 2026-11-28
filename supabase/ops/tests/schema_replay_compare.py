#!/usr/bin/env python3
"""Compare a local replay's metadata-only fingerprint with a reviewed baseline.

A difference is evidence for investigation, not automatic proof of schema
drift: engine versions, column ordinals and ACL ordering can differ.
Never connect to a hosted database and never read application rows.
"""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import urlparse

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--baseline", type=Path, required=True)
parser.add_argument("--actual", type=Path, required=True, help="Write the local metadata snapshot here")
parser.add_argument("--report", type=Path, required=True)
parser.add_argument("--catalog-input", type=Path, help="Compare a previously captured local catalog artifact instead of connecting")
args = parser.parse_args()
paths = [args.baseline, args.actual, args.report]
if args.catalog_input:
    paths.append(args.catalog_input)
if len({p.resolve() for p in paths}) != len(paths):
    raise SystemExit("Baseline, source, actual and report paths must be distinct")
if args.catalog_input:
    categories = json.loads(args.catalog_input.read_text())
    if isinstance(categories, dict):
        categories = categories["categories"]
else:
    url = os.environ.get("PGURL", "")
    parsed = urlparse(url)
    if parsed.scheme not in {"postgres", "postgresql"} or parsed.hostname not in {"127.0.0.1", "localhost", "::1"} or parsed.query or parsed.fragment:
        raise SystemExit("Explicit local PostgreSQL URL required (no query overrides)")
    if any(os.environ.get(key) for key in ("PGHOSTADDR", "PGSERVICE", "PGOPTIONS")):
        raise SystemExit("Unexpected libpq connection override")
    sql = Path(__file__).with_name("schema_replay_fingerprint.sql")
    raw = subprocess.check_output(["psql",url,"-XqAt","-v","ON_ERROR_STOP=1","-f",str(sql)], text=True)
    categories = json.loads(raw)
expected = json.loads(args.baseline.read_text())["categories"]

def index(rows):
    result = {}
    if not isinstance(rows,list) or not rows:
        raise ValueError("Empty or malformed metadata snapshot")
    for row in rows:
        key = (row["schema_name"],row["kind"])
        if key in result or type(row["objects"]) is not int or row["objects"] < 1 or not re.fullmatch(r"[a-f0-9]{32}", row["fingerprint"]):
            raise ValueError("Duplicate or malformed fingerprint: " + repr(key))
        result[key] = row
    return result

old,new = index(expected),index(categories)
args.actual.write_text(json.dumps({"scope":"metadata only; local replay","categories":categories},indent=2)+"\n")
diff = []
for key in sorted(old.keys() | new.keys()):
    if old.get(key) != new.get(key):
        diff.append({"schema_name":key[0],"kind":key[1],"expected":old.get(key),"actual":new.get(key)})
report = {"baseline":str(args.baseline),"expected_categories":len(old),"actual_categories":len(new),"matching_categories":len(old.keys() & new.keys())-sum(x["expected"] is not None and x["actual"] is not None for x in diff),"differences":diff}
args.report.write_text(json.dumps(report,indent=2)+"\n")
print(f"Strict metadata comparison: {report['matching_categories']} matching; {len(diff)} differing/missing/extra categories.")
if diff:
    raise SystemExit("SCHEMA PARITY NOT ESTABLISHED; inspect report, no automatic waivers.")
print("Selected catalog representations match; remaining runtime and platform configuration gates still required.")
