"""Concurrent manual SMS reservations against disposable PG17 only.
No worker START, no modem, no network SMS. Run after test_manual_communications.sql.
"""
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import uuid4

SCHOOL = "10000000-0000-4000-8000-000000000001"
SCOPE = "a1000000-0000-4000-8000-000000000004"
ACTORS = ("a4000000-0000-4000-8000-000000000001",
          "20000000-0000-4000-8000-000000000001")
DB = ["psql", "-X", "-qAt", "-h", "localhost", "-U", "postgres",
      "-d", "connect_test", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]


def sql(query, check=True):
    return subprocess.run(DB + ["-c", query], capture_output=True, text=True,
                          check=check, timeout=30)


def value(query):
    return sql(query).stdout.strip()


def auth(actor):
    return f"SET ROLE authenticated; SET request.jwt.claim.sub='{actor}'; "


def preview(actor, template):
    return json.loads(value(auth(actor) + f"SELECT public.klasse_sms_manual('{SCHOOL}',"
        f"'preview','classroom','{SCOPE}','{template}');"))


def reserve(actor, template, key, digest):
    # Keep the transaction open briefly after reservation so the competing
    # independent connection really waits on the school row lock.
    return (f"BEGIN; {auth(actor)} SELECT public.klasse_sms_manual('{SCHOOL}',"
            f"'enqueue','classroom','{SCOPE}','{template}',NULL,'{key}','{digest}');"
            " SELECT pg_sleep(0.35); COMMIT;")


def race(calls):
    barrier = Barrier(len(calls))

    def run(query):
        barrier.wait(timeout=10)
        p = sql(query, check=False)
        if p.returncode:
            assert "22023" in p.stderr, p.stderr
            return {"error": p.stderr}
        return json.loads(p.stdout.strip())

    with ThreadPoolExecutor(max_workers=len(calls)) as pool:
        return list(pool.map(run, calls))


def count():
    return int(value("SELECT count(*) FROM klasse_connect_private.sms_outbox "
                     "WHERE origin_kind='manual';"))


def main():
    # Reuse exactly the reviewed synthetic setup (not assertions or DDL).
    fixture = Path(__file__).with_name("test_manual_communications.sql").read_text()
    start = fixture.index("BEGIN;\n-- All test reservations")
    end = fixture.index("SET LOCAL ROLE authenticated;", start)
    subprocess.run(DB, input=fixture[start:end] + "\nCOMMIT;\n", text=True, check=True, timeout=30)
    assert count() == 0
    # Same request, two independent HTTP/DB sessions: both can return success,
    # but one is idempotent readback and exactly two unique jobs exist.
    p = preview(ACTORS[0], "notice")
    assert p["total"] == 2 and p["can_send"]
    call = reserve(ACTORS[0], "notice", uuid4(), p["preview"])
    outcomes = race([call, call])
    assert sorted(x["existing"] for x in outcomes) == [False, True], outcomes
    assert outcomes[0]["id"] == outcomes[1]["id"] and count() == 2
    print("PASS: concurrent retries return one batch; two unique jobs.")

    # Distinct staff members and keys, same audience/template: both previews
    # are valid initially; the loser must reconfirm the changed audience.
    p = [preview(a, "meeting") for a in ACTORS]
    assert all(x["total"] == 2 and x["can_send"] for x in p), p
    outcomes = race([reserve(a, "meeting", uuid4(), x["preview"]) for a, x in zip(ACTORS, p)])
    assert sum("id" in x for x in outcomes) == 1, outcomes
    assert sum("AUDIENCE_CHANGED" in x.get("error", "") for x in outcomes) == 1, outcomes
    assert count() == 4
    print("PASS: overlapping collective sends cannot duplicate contacts.")

    # Different templates with the same two remaining shared reservations.
    # Reset only synthetic manual batches from prior race; no historical fixture mutation.
    sql("DELETE FROM klasse_connect_private.sms_outbox WHERE origin_kind='manual'; "
        "DELETE FROM klasse_connect_private.sms_manual_batches;")
    used = int(value("SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE "
                     f"escola_id='{SCHOOL}' AND origin_kind IN ('automation','manual') "
                     "AND origin_day=(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date;"))
    assert used + 2 <= 500
    sql(f"UPDATE klasse_connect_private.school_modem SET automation_daily_limit={used+2},"
        f"automation_priority_reserve_percent=0 WHERE escola_id='{SCHOOL}';")
    templates = ("notice", "contact")
    p = [preview(a, t) for a, t in zip(ACTORS, templates)]
    assert all(x["total"] == 2 and x["remaining"] == 2 and x["can_send"] for x in p), p
    outcomes = race([reserve(a, t, uuid4(), x["preview"]) for a, t, x in zip(ACTORS, templates, p)])
    assert sum("id" in x for x in outcomes) == 1, outcomes
    assert sum("MANUAL_SMS_BUDGET" in x.get("error", "") for x in outcomes) == 1, outcomes
    assert count() == 2
    assert int(value(f"SELECT klasse_connect_private.sms_daily_budget('{SCHOOL}',"
                     "(statement_timestamp() AT TIME ZONE 'Africa/Luanda')::date);")) == 0
    print("PASS: different collective sends cannot exceed the shared quota; no partial batch.")


if __name__ == "__main__":
    main()
