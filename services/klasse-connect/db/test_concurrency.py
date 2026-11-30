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


if __name__=="__main__":
    main()
