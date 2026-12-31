"""Disposable PG17 concurrency, exact same prepared roster under two connections."""
import concurrent.futures
import subprocess

def prepare():
    result=subprocess.run(["psql","-X","-v","ON_ERROR_STOP=1","-Atc",
        "SET ROLE service_role; SET qa.role='service_role'; SELECT public.qa_aluno_submit();"],
        text=True,capture_output=True,check=True)
    assert result.stdout.strip().splitlines()[-1]=="t",result.stdout
# Incomplete or mismatched roster must fail before any receipt exists.
bad=subprocess.run(["psql","-X","-v","ON_ERROR_STOP=1","-Atc",
    "SET ROLE service_role; SET qa.role='service_role'; SELECT public.qa_aluno_submit(jsonb_build_array(public.qa_aluno_roster()->0));"],
    text=True,capture_output=True)
assert bad.returncode!=0 and "PAUTA_ALUNO_ROSTER_CHANGED" in bad.stderr,bad.stderr
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    list(pool.map(lambda _:prepare(),range(2)))
print("2 concurrent identical preparations succeeded; SQL checks one immutable receipt, two pupils.")
