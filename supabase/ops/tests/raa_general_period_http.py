"""Exercise the exact marked document RPC through genuine local GoTrue JWT.
Only loopback Supabase, empty fixture, synthetic marks and membership. No
production credentials, historical migration replay, or legal certification.
"""
import hashlib
import json
import secrets
import subprocess
import time
import uuid
from pathlib import Path
from urllib import request, error
from urllib.parse import urlparse

root = Path(__file__).resolve().parents[3]
state = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base, db = state["API_URL"], state["DB_URL"]
assert urlparse(base).hostname in {"127.0.0.1", "localhost", "::1"}
assert urlparse(db).hostname in {"127.0.0.1", "localhost", "::1"}
anon, service = state["ANON_KEY"], state["SERVICE_ROLE_KEY"]

def sql(statement):
    return subprocess.check_output(["psql", db, "-XAt", "-v", "ON_ERROR_STOP=1", "-c", statement], text=True).strip()

def file_sql(path):
    subprocess.run(["psql", db, "-X", "-v", "ON_ERROR_STOP=1", "-f", str(path)], check=True)

def extract(path, name):
    source = (root / "supabase/migration_candidates" / path).read_text()
    start = source.index("CREATE FUNCTION " + name + "(")
    end = source.index("END $$;", start) + len("END $$;")
    return source[start:end]

file_sql(root / "supabase/ops/tests/raa_general_period_http_fixture.sql")
for path, name in [
    ("raa_general_period_contract_v1.sql", "internal.raa_general_period_components_v1"),
    ("raa_general_period_readers_v1.sql", "internal.raa_general_period_summary_v1"),
    ("raa_general_period_document_rows_v1.sql", "public.raa_document_period_rows_v1"),
]:
    sql(extract(path, name))
# Use the exact execution ACL statements from the document candidate; pure
# helper default privileges are explicitly removed first, as in predecessors.
sql("REVOKE ALL ON FUNCTION internal.raa_general_period_components_v1(jsonb,integer) FROM PUBLIC,anon,authenticated,service_role; REVOKE ALL ON FUNCTION internal.raa_general_period_summary_v1(jsonb,integer,jsonb) FROM PUBLIC,anon,authenticated,service_role;")
source = (root / "supabase/migration_candidates/raa_general_period_document_rows_v1.sql").read_text()
acl = "\n".join(line for line in source.splitlines() if line.startswith(("GRANT EXECUTE ON FUNCTION internal.raa_general_period_", "REVOKE ALL ON FUNCTION public.raa_document_period_rows_v1", "GRANT EXECUTE ON FUNCTION public.raa_document_period_rows_v1")))
assert len(acl.splitlines()) == 4
sql(acl)
sql("NOTIFY pgrst,'reload schema';")

def ident(n):
    return str(uuid.UUID(hashlib.md5(f"raa-http-synthetic-{n}".encode()).hexdigest()))

def http(path, token, body=None, *, method="POST", key=None):
    req = request.Request(base + path, data=None if body is None else json.dumps(body).encode(),
        method=method, headers={"apikey":key or anon,"Authorization":"Bearer "+token,
        "Content-Type":"application/json"})
    try:
        with request.urlopen(req, timeout=30) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw else None
    except error.HTTPError as exc:
        raw = exc.read()
        return exc.code, json.loads(raw) if raw else None

def ok(result):
    code, payload = result
    assert 200 <= code < 300, ("HTTP", code, (payload or {}).get("code") if isinstance(payload,dict) else None)
    return payload

def deny(result):
    code, _ = result
    assert code in {400,401,403,404}, ("expected explicit denial", code)

def login(role, school, *, membership=True):
    email = "raa-" + uuid.uuid4().hex + "@example.invalid"
    password = secrets.token_urlsafe(32) + "Aa!1"
    user = ok(http("/auth/v1/admin/users", service, {"email":email,"password":password,"email_confirm":True,
        "app_metadata":{"escola_id":ident(school)}}, key=service))
    uid = str(uuid.UUID((user.get("user") or user)["id"]))
    sql(f"INSERT INTO public.profiles(user_id,role,escola_id,current_escola_id) VALUES('{uid}','{role}','{ident(school)}','{ident(school)}')")
    if membership:
        sql(f"INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('{ident(school)}','{uid}','{role}')")
    session = ok(http("/auth/v1/token?grant_type=password",anon,{"email":email,"password":password}))
    token = session["access_token"]
    assert session["user"]["id"] == uid and len(token.split(".")) == 3
    assert ok(http("/auth/v1/user",token,method="GET"))["id"] == uid
    assert sql(f"SELECT count(*) FROM auth.sessions WHERE user_id='{uid}'") != "0"
    return uid, token

def body(c, *, second=False):
    return {"p_escola_id":ident(2 if c==3 else 1),"p_turma_id":ident(40+c),
        "p_offerings":[ident(50+c)],"p_matriculas":[ident(100+c*10+(2 if second else 1))]}

def rpc(token, args, *, key=None):
    return http("/rest/v1/rpc/raa_document_period_rows_v1",token,args,key=key)

dp_id, dp = login("diretor_pedagogico",1)
# PostgREST's schema cache reload is asynchronous. Retry missing function
# only, never authorization or business-rule errors.
for _ in range(20):
    result = rpc(dp,body(1))
    if result[0] != 404:
        break
    time.sleep(1)
rows = ok(result)
assert [r["trimestre"] for r in rows] == [1,2,3]
assert [r["mt"] for r in rows] == [11,13,15], rows
assert all(r["mfd_percurso"] == 13 for r in rows)
assert rows[0]["mac"] == 10.1 and rows[0]["npt"] == 10.9
exam = ok(rpc(dp,body(2)))
assert [r["mt"] for r in exam] == [12,14,13], exam
assert exam[2]["mac"] == 13.5 and exam[2]["npt"] is None
assert all(r["mfd_percurso"] is None for r in exam)
missing = ok(rpc(dp,body(1,second=True)))
assert missing[0]["mac"] == 0 and missing[0]["mt"] is None
assert missing[1]["mac"] is None and missing[1]["mt"] is None
assert all(r["mfd_percurso"] is None for r in missing)

_, dg = login("admin_financeiro",1)
_, secretary = login("secretaria",1)
_, other = login("diretor_pedagogico",2)
_, teacher = login("professor",1)
_, student = login("aluno",1)
_, no_membership = login("diretor_pedagogico",1,membership=False)
for token in (dg,secretary):
    assert ok(rpc(token,body(1))) == rows
    deny(rpc(token,body(3)))
assert len(ok(rpc(other,body(3)))) == 3
deny(rpc(other,body(1)))
for token in (teacher,student,no_membership,anon):
    deny(rpc(token,body(1)))
deny(rpc(service,body(1),key=service))
deny(rpc(dp,body(3)))
deny(rpc(dp,{**body(1),"p_offerings":[ident(53)]}))
deny(rpc(dp,{**body(1),"p_matriculas":[ident(121)]}))
deny(rpc(dp,{**body(1),"p_offerings":[ident(51),ident(51)]}))
deny(rpc(dp,{**body(1),"p_matriculas":[ident(111),ident(111)]}))
assert ok(http("/rest/v1/notas?select=escola_id",dp,method="GET"))
assert all(r["escola_id"] == ident(1) for r in ok(http("/rest/v1/notas?select=escola_id",dp,method="GET")))
# Same still-valid signed JWT loses access immediately after role removal.
sql(f"DELETE FROM public.escola_users WHERE escola_id='{ident(1)}' AND user_id='{dp_id}'")
assert ok(http("/auth/v1/user",dp,method="GET"))["id"] == dp_id
deny(rpc(dp,body(1)))
assert ok(http("/rest/v1/notas?select=id",dp,method="GET")) == []
print("RAA_REAL_GOTRUE_JWT_DOCUMENT_ROWS_PASSED: transition/exam/zero/exemption, 7 sessions, tenant isolation, exact scope and live membership revocation. Synthetic schema; not official annual documents.")
