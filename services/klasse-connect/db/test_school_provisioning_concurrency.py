"""Real independent PostgreSQL sessions; synthetic fixture, no SMS transport."""
import json
import subprocess
import time

DB=["psql","-X","-qAt","-h","localhost","-U","postgres","-d","connect_provisioning_test","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
A="20000000-0000-4000-8000-000000000001"
ADMIN="20000000-0000-4000-8000-000000000002"
S="10000000-0000-4000-8000-000000000001"
B="10000000-0000-4000-8000-000000000002"
OFF=dict(test=False,manual=False,finance=False,automation=False)
ON=dict(test=True,manual=True,finance=True,automation=True)
TEST=dict(OFF,test=True)

def run(q):
    return subprocess.run(DB+["-c",q],capture_output=True,text=True,check=True,timeout=20).stdout.strip()

def configure(s,old,new):
    return f"SELECT public.klasse_connect_school_provisioning('{s}','{A}','{json.dumps(old)}','{json.dumps(new)}');"

def state(s):
    return json.loads(run(f"SET ROLE service_role; SELECT public.klasse_connect_school_provisioning('{s}','{A}');"))

def setup(s):
    raw=run(f"SET ROLE authenticated; SET request.jwt.claim.sub='{ADMIN}'; SELECT public.klasse_connect_manage('{s}','issue_setup','Fixture')->>'pairing_code';")
    assert len(raw)==64, raw
    return raw

def pair(code,token,fp):
    return f"SELECT public.klasse_connect_pair_setup(encode(sha256(convert_to('{code}','UTF8')),'hex'),'{token}','{fp}');"

def blocked(first,second,expected_error=None):
    # Keep the winning transaction open using a psql stdin pipe; wait until
    # the loser is actually blocked on a PG lock before committing the winner.
    p=subprocess.Popen(DB,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,bufsize=1)
    q=None
    try:
        p.stdin.write("BEGIN; SET LOCAL ROLE service_role; "+first+"\n\\echo READY\n")
        p.stdin.flush()
        lines=[]
        while True:
            line=p.stdout.readline()
            if line.strip()=="READY": break
            if not line: raise AssertionError(p.stderr.read())
            lines.append(line.strip())
        q=subprocess.Popen(DB+["-c","SET application_name='connect-provision-race'; SET ROLE service_role; "+second],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
        deadline=time.monotonic()+8
        while time.monotonic()<deadline:
            if run("SELECT count(*) FROM pg_stat_activity WHERE application_name='connect-provision-race' AND wait_event_type='Lock';")=="1": break
            if q.poll() is not None: raise AssertionError(q.communicate())
            time.sleep(.05)
        else: raise AssertionError("second session never waited on a PostgreSQL lock")
        p.stdin.write("COMMIT;\n\\q\n");p.stdin.flush()
        out,err=q.communicate(timeout=15)
        p.wait(timeout=5)
        assert p.returncode==0,p.stderr.read()
        if expected_error: assert q.returncode!=0 and expected_error in err,err
        else: assert q.returncode==0,(out,err)
        return lines,out.strip()
    finally:
        if p.poll() is None: p.kill();p.wait()
        if q is not None and q.poll() is None: q.kill();q.wait()

def main():
    # First authorization wins; second admin cannot overwrite stale snapshot.
    blocked(configure(S,OFF,ON),configure(S,OFF,TEST),"40001")
    assert state(S)["flags"]==ON and not state(S)["modem_bound"]
    assert state(B)["flags"]==OFF
    code=setup(S)
    # Disable while real setup is waiting: association inherits the new flags.
    _,result=blocked(configure(S,ON,OFF),pair(code,"a"*64,"f"*64))
    assert result=="t",result
    assert state(S)["modem_bound"] and state(S)["flags"]==OFF
    assert run(f"SELECT count(*) FROM klasse_connect_private.school_provisioning_pending WHERE escola_id='{S}';")=="0"
    # Reverse order: pairing first, then authorization touches the bound row.
    run(f"INSERT INTO public.escola_users VALUES('{B}','{ADMIN}','k12','admin',NULL);")
    code=setup(B)
    blocked(pair(code,"b"*64,"e"*64),configure(B,OFF,ON))
    assert state(B)["modem_bound"] and state(B)["flags"]==ON
    assert state(S)["flags"]==OFF
    # Lease a test in B and prove concurrent disable-before-START never returns payload.
    run("SET ROLE service_role; SELECT public.klasse_connect_heartbeat(repeat('b',64),'ready_for_test',repeat('e',64));")
    job=run(f"SET ROLE authenticated; SET request.jwt.claim.sub='{ADMIN}'; SELECT public.klasse_connect_central('{B}','test',gen_random_uuid(),'+244923000001',true)->>'id';")
    claim=json.loads(run("SET ROLE service_role; SELECT public.klasse_sms_worker(repeat('b',64),'claim');"))
    assert claim["job"]["id"]==job
    lease=claim["job"]["lease"]
    _,result=blocked(configure(B,ON,OFF),f"SELECT public.klasse_sms_worker(repeat('b',64),'start','{job}','{lease}');")
    assert json.loads(result)=={"ok":False,"code":"conflict"}
    assert run(f"SELECT state||':'||failure_reason FROM klasse_connect_private.sms_outbox WHERE id='{job}';")=="not_sent:business_invalidated"
    print("PASS: stale admin, both association orders, tenant isolation, disable-before-START.")

if __name__=="__main__":
    main()
