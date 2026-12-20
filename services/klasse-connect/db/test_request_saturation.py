"""Disposable database: concurrent real rate-limit RPC, not HTTP load or a mock."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from test_concurrency import sql

SCHOOL_A="10000000-0000-4000-8000-000000000001"
SCHOOL_B="10000000-0000-4000-8000-000000000002"
def request(token, lane, ip="a"):
    return sql(f"SET ROLE service_role; SELECT public.klasse_connect_request_limit(repeat('{ip}',64),repeat('{token}',64),'{lane}');")
def burst(count, func):
    # Each wave has simultaneous independent PG sessions, below max_connections.
    gate=Barrier(count)
    def run(i):
        gate.wait(timeout=15)
        return func(i)
    with ThreadPoolExecutor(max_workers=count) as pool:
        return list(pool.map(run, range(count)))
def main():
    sql(f"INSERT INTO klasse_connect_private.gateways(escola_id,label,pairing_expires_at,token_hash,paired_at) VALUES('{SCHOOL_A}','saturation A',now(),repeat('1',64),now()),('{SCHOOL_B}','saturation B',now(),repeat('2',64),now());")
    try:
        first=burst(40,lambda _:request("1","claim"))
        assert first.count("allowed")==30 and first.count("limited")==10,first
        assert request("1","ack")=="allowed"
        assert request("2","claim")=="allowed"
        assert request("3","claim")=="unauthorized"
        sql("UPDATE public.public_rate_limits SET count=599,window_start=now(),blocked_until=NULL WHERE scope='klasse_connect_ip_work' AND key=repeat('a',64);")
        second=burst(12,lambda _:request("2","claim"))
        assert second.count("allowed")==1 and second.count("limited")==11,second
        assert request("2","ack")=="allowed"
        assert request("2","claim","b")=="allowed"
        assert sql("SELECT count(*) FROM public.public_rate_limits WHERE scope='klasse_connect_device_work'")=="2"
        print("PASS: atomic concurrent device/IP limits, ACK lane, tenant-independent device and unknown-token bound.")
    finally:
        sql("DELETE FROM public.public_rate_limits WHERE scope LIKE 'klasse_connect_%'; DELETE FROM klasse_connect_private.gateways WHERE token_hash IN (repeat('1',64),repeat('2',64));")
if __name__=="__main__":
    main()
