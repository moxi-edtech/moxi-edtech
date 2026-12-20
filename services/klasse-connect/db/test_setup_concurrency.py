"""Race the initial binding and pairing on independent PG17 sessions."""
import hashlib
import json
from test_concurrency import sql, race

ADMIN="20000000-0000-4000-8000-000000000001"
SCHOOLS=("a7000000-0000-4000-8000-000000000001","a7000000-0000-4000-8000-000000000002",
         "a7000000-0000-4000-8000-000000000003","a7000000-0000-4000-8000-000000000004")


def issue(school):
    data=json.loads(sql(f"SET ROLE authenticated; SET request.jwt.claim.sub='{ADMIN}'; "
        f"SELECT public.klasse_connect_manage('{school}','issue_setup','Fixture PC');"))
    return hashlib.sha256(data["pairing_code"].encode()).hexdigest()


def pair(code, token, modem):
    return ("SET ROLE service_role; SELECT to_json(public.klasse_connect_pair_setup("
            f"'{code}',repeat('{token}',64),repeat('{modem}',64)));")


def main():
    try:
        for s in SCHOOLS:
            sql(f"INSERT INTO public.escolas VALUES('{s}'); "
                f"INSERT INTO public.escola_users VALUES('{s}','{ADMIN}','k12','admin',NULL);")
        # Two valid setup codes for the same school, different hardware.
        a,b=issue(SCHOOLS[0]),issue(SCHOOLS[0])
        result=race([pair(a,"1","a"),pair(b,"2","b")])
        assert sum(result)==1,result
        winner="a" if result[0] else "b"
        assert sql(f"SELECT fingerprint FROM klasse_connect_private.school_modem WHERE escola_id='{SCHOOLS[0]}'")==winner*64
        # Two independent schools try to register the same hardware.
        a,b=issue(SCHOOLS[1]),issue(SCHOOLS[2])
        result=race([pair(a,"3","c"),pair(b,"4","c")])
        assert sum(result)==1,result
        assert sql("SELECT count(*) FROM klasse_connect_private.school_modem WHERE fingerprint=repeat('c',64)")=="1"
        # Replay of the same setup code concurrently cannot pair two agents.
        a=issue(SCHOOLS[3])
        result=race([pair(a,"5","d"),pair(a,"6","d")])
        assert sum(result)==1,result
        assert sql(f"SELECT count(*) FROM klasse_connect_private.gateways WHERE escola_id='{SCHOOLS[3]}' AND paired_at IS NOT NULL")=="1"
        print("PASS: same-school first binding, cross-school hardware ownership, concurrent code replay.")
    finally:
        for s in SCHOOLS:
            sql(f"DELETE FROM public.escola_users WHERE escola_id='{s}'; DELETE FROM public.escolas WHERE id='{s}';")


if __name__=="__main__":
    main()
