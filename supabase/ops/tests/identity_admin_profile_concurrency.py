"""PostgreSQL 17 disposable fixture; no hosted database or real accounts."""
import os
import subprocess
import time

assert os.environ.get("PGHOST") in ("localhost", "127.0.0.1") or os.environ.get("PGHOST", "").startswith(("/private/tmp/klasse-identity-pg.", "/tmp/klasse-identity-pg."))
assert os.environ.get("PGPORT") == "55439"
psql = ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]
def sql(q):
    return subprocess.check_output(psql + ["-c", q], text=True, timeout=15).strip()

assert sql("select current_setting('server_version_num')::int/10000") == "17"
sql("""
INSERT INTO auth.users(id) VALUES(public.test_id(9811)),(public.test_id(9812));
INSERT INTO auth.sessions(id,user_id) VALUES(public.test_id(9821),public.test_id(9811));
INSERT INTO public.profiles(user_id,nome,role) VALUES
 (public.test_id(9811),'Synthetic global','super_admin'),(public.test_id(9812),'Synthetic target','professor');
""")
prefix = "SELECT set_config('test.uid',public.test_id(9811)::text,false),set_config('test.sid',public.test_id(9821)::text,false),set_config('test.rotation','false',false); SET ROLE authenticated;"
write = "SELECT public.klasse_identity_admin_update_profile(public.test_id(9812),'Changed','923000781','Synthetic target',NULL);"
for hold in (
    "SELECT pg_advisory_xact_lock(pg_catalog.hashtextextended('identity-profile-phone:923000781',0));",
    "SELECT user_id FROM public.profiles WHERE user_id=public.test_id(9812) FOR UPDATE;",
):
    holder=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,bufsize=1)
    try:
        holder.stdin.write("BEGIN; "+hold+"\n\\echo LOCKED\n")
        holder.stdin.flush()
        while True:
            line=holder.stdout.readline()
            assert line,"holder exited"
            if line.strip()=="LOCKED": break
        started=time.monotonic()
        result=subprocess.run(psql+["-c",prefix+write],text=True,capture_output=True,timeout=10)
        assert result.returncode != 0 and "PT409: IDENTITY_PROFILE_CONFLICT" in result.stderr,(result.stdout,result.stderr)
        assert time.monotonic()-started < 8,"unbounded contention"
        assert sql("SELECT nome='Synthetic target' AND telefone IS NULL AND role='professor' FROM public.profiles WHERE user_id=public.test_id(9812)")=="t"
    finally:
        if holder.poll() is None:
            holder.stdin.write("ROLLBACK;\n\\q\n")
            holder.stdin.flush()
            holder.communicate(timeout=5)
assert '"nome": "Changed"' in sql(prefix+write)
assert sql("SELECT nome='Changed' AND telefone='923000781' AND role='professor' FROM public.profiles WHERE user_id=public.test_id(9812)")=="t"
print("PASS profile writer: bounded phone and row contention, no partial mutation, explicit subsequent save")
# Remove only these synthetic rows so other tests keep their fixtures.
sql("DELETE FROM public.profiles WHERE user_id IN(public.test_id(9811),public.test_id(9812)); DELETE FROM auth.sessions WHERE id=public.test_id(9821); DELETE FROM auth.users WHERE id IN(public.test_id(9811),public.test_id(9812));")
