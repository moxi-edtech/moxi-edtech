"""Integration test for real concurrent PG17 sessions; fixture DB only."""
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier


def sql(query):
    p = subprocess.run(["psql","-X","-qAt","-h","localhost","-U","postgres",
                        "-d","connect_test","-v","ON_ERROR_STOP=1","-c",query],
                       capture_output=True,text=True,check=True,timeout=20)
    return p.stdout.strip()


def race(queries):
    barrier = Barrier(len(queries))
    def run(query):
        barrier.wait(timeout=10)
        return json.loads(sql(query))
    with ThreadPoolExecutor(max_workers=len(queries)) as pool:
        return list(pool.map(run, queries))


def main():
    job=sql("SET ROLE service_role; SELECT public.klasse_sms_enqueue("
        "'10000000-0000-4000-8000-000000000001',gen_random_uuid(),"
        "'+244923000001','Concurrent test',now()+interval '1 day');")
    second=sql("SET ROLE service_role; SELECT public.klasse_sms_enqueue("
        "'10000000-0000-4000-8000-000000000001',gen_random_uuid(),"
        "'+244923000001','Second concurrent test',now()+interval '1 day');")
    calls=[f"SET ROLE service_role; SELECT public.klasse_sms_worker(repeat('{t}',64),'claim');" for t in ("c","d")]
    claims=race(calls)
    winners=[i for i,c in enumerate(claims) if c.get("job")]
    assert len(winners)==1, claims
    winner=winners[0]
    token=("c","d")[winner]
    lease=claims[winner]["job"]["lease"]
    assert claims[winner]["job"]["id"] in (job,second)
    job=claims[winner]["job"]["id"]
    start=f"SET ROLE service_role; SELECT public.klasse_sms_worker(repeat('{token}',64),'start','{job}','{lease}');"
    starts=race([start,start])
    assert sum(x["ok"] for x in starts)==1, starts
    assert sum(bool(x.get("job")) for x in starts)==1, starts
    other=("d","c")[winner]
    assert json.loads(sql(f"SET ROLE service_role; SELECT public.klasse_sms_worker(repeat('{other}',64),'claim');"))["job"] is None
    assert sql(f"SELECT state FROM klasse_connect_private.sms_outbox WHERE id='{job}'")=="sending"
    print("PASS: two gateways, one lease, one physical-send authorization.")

    # Real independent transactions: stale owner's ACK races the new owner's claim.
    worker=lambda t,action,args="": f"SET ROLE service_role; SELECT public.klasse_sms_worker(repeat('{t}',64),'{action}'{args});"
    sql(f"UPDATE klasse_connect_private.gateways SET modem_state='absent',modem_fingerprint=NULL WHERE token_hash=repeat('{token}',64);")
    sql(f"UPDATE klasse_connect_private.sms_outbox SET started_at=clock_timestamp()-interval '6 minutes' WHERE id='{job}';")
    outcomes=race([worker(token,"ack",f",'{job}','{lease}','accepted',42"),worker(other,"claim")])
    assert outcomes[0]["ok"] and outcomes[1]["job"], outcomes
    assert sql(f"SELECT state FROM klasse_connect_private.sms_outbox WHERE id='{job}'")=="accepted"
    next_job=outcomes[1]["job"]["id"]
    old_lease=outcomes[1]["job"]["lease"]
    sql(f"UPDATE klasse_connect_private.sms_outbox SET lease_until=clock_timestamp()-interval '1 second' WHERE id='{next_job}';")
    outcomes=race([worker(other,"start",f",'{next_job}','{old_lease}'"),worker(other,"claim")])
    assert not outcomes[0]["ok"] and outcomes[1]["job"]["lease"]!=old_lease, outcomes
    new_lease=outcomes[1]["job"]["lease"]

    # Race revocation with START using the real authorized management function.
    # Either START wins first or revocation does; no later command may be authorized.
    gateway=sql(f"SELECT id FROM klasse_connect_private.gateways WHERE token_hash=repeat('{other}',64);")
    revoke=("SET ROLE authenticated; SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000001'; "
            f"SELECT public.klasse_connect_manage('10000000-0000-4000-8000-000000000001','revoke',NULL,'{gateway}');")
    outcomes=race([worker(other,"start",f",'{next_job}','{new_lease}'"),revoke])
    assert outcomes[1]["revoked"], outcomes
    assert json.loads(sql(worker(other,"start",f",'{next_job}','{new_lease}'")))["code"]=="unauthorized"
    assert json.loads(sql(worker(other,"ack",f",'{next_job}','{new_lease}','accepted',42")))["code"]=="unauthorized"
    state=sql(f"SELECT state FROM klasse_connect_private.sms_outbox WHERE id='{next_job}'")
    assert state==("sending" if outcomes[0]["ok"] else "leased"), (outcomes,state)
    # Restore only disposable fixture rows for the following independent contracts.
    sql(f"DELETE FROM klasse_connect_private.sms_outbox WHERE id IN ('{job}','{next_job}');")
    sql(f"UPDATE klasse_connect_private.gateways SET revoked_at=NULL,token_hash=repeat('{other}',64) WHERE id='{gateway}';")
    sql("UPDATE klasse_connect_private.gateways SET modem_state='ready_for_test',modem_fingerprint=repeat('f',64),last_seen_at=clock_timestamp() WHERE token_hash IN (repeat('c',64),repeat('d',64));")
    sql("UPDATE klasse_connect_private.school_modem SET active_gateway=NULL WHERE escola_id='10000000-0000-4000-8000-000000000001';")
    print("PASS: concurrent failover/late ACK, expired lease/START, revocation/START and revoked ACK.")


if __name__=="__main__":
    main()
