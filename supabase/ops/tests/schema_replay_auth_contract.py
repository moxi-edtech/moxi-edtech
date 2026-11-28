#!/usr/bin/env python3
"""Real GoTrue JWTs and PostgREST against the fresh full replay (synthetic only)."""
import json
import os
import subprocess
import uuid
from urllib import error, request
from urllib.parse import urlparse

status = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base = status["API_URL"].rstrip("/")
anon, service = status["ANON_KEY"], status["SERVICE_ROLE_KEY"]
pgurl = os.environ["PGURL"]

def local_url(value, schemes):
    p = urlparse(value)
    assert p.scheme in schemes and p.hostname in {"127.0.0.1", "localhost", "::1"}
    assert not p.query and not p.fragment
    return p

local_url(base, {"http", "https"})
db = local_url(pgurl, {"postgres", "postgresql"})
reported = local_url(status["DB_URL"], {"postgres", "postgresql"})
assert (db.port, db.path, db.username) == (reported.port, reported.path, reported.username)
assert not any(os.environ.get(k) for k in ("PGHOSTADDR", "PGSERVICE", "PGOPTIONS"))
opener = request.build_opener(request.ProxyHandler({}))
password = "Replay-local-only-2026!fixture"

def http(path, key, token=None, body=None, method="POST"):
    headers = {"apikey": key, "Content-Type": "application/json", "Prefer": "return=representation"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = request.Request(base + path, headers=headers,
                          data=None if body is None else json.dumps(body).encode(), method=method)
    try:
        with opener.open(req, timeout=20) as response:
            data = response.read()
            return response.status, json.loads(data) if data else None
    except error.HTTPError as exc:
        try:
            data = json.loads(exc.read())
        except (ValueError, UnicodeError):
            data = {}
        # Never print credentials or full responses.
        return exc.code, {"code": data.get("code"), "error_code": data.get("error_code")}

def sql(statement, **params):
    args = ["psql", pgurl, "-XqAt", "-v", "ON_ERROR_STOP=1"]
    for name, value in params.items():
        args += ["-v", name + "=" + str(value)]
    return subprocess.check_output(args, input=statement, text=True).strip()

def rpc(token, name, body):
    return http("/rest/v1/rpc/" + name, anon, token, body)

def ok(result, label):
    code, body = result
    assert 200 <= code < 300, (label, code, body if code >= 400 else None)
    return body

def deny(result, label):
    code, body = result
    assert code in (401, 403), (label, code)
    assert isinstance(body, dict) and body.get("code") == "42501", (label, body)

# Refuse to provision outside an empty app schema. Earlier diagnostic
# signups may already exist, but no school may exist in the fresh replay.
assert sql("SELECT count(*) FROM public.escolas;") == "0", "fresh schema required"
a, b = str(uuid.uuid4()), str(uuid.uuid4())
sql("""
BEGIN;
INSERT INTO public.escolas(id,nome,status,onboarding_finalizado)
VALUES (:'a'::uuid,'Replay Auth Fixture Alpha','ativa',true),
       (:'b'::uuid,'Replay Auth Fixture Beta','ativa',true);
COMMIT;
""", a=a, b=b)

def create_user(label, tenant=None, role="secretaria"):
    email = "replay-" + label + "-" + uuid.uuid4().hex[:12] + "@example.test"
    # Client-controlled metadata is intentionally misleading for tenant actors.
    user = ok(http("/auth/v1/admin/users", service, service, {
        "email": email, "password": password, "email_confirm": True,
        "user_metadata": {"full_name": "Replay Auth Fixture " + label, "role": "super_admin"}
    }), "GoTrue create " + label)
    uid = str(uuid.UUID(user["id"]))
    school = tenant or ""
    # Profile provisioning is performed only as the disposable DB owner,
    # never using metadata claims as an authorization source.
    affected = sql("""
BEGIN;
UPDATE public.profiles
SET nome=:'label', role=:'role'::public.user_role,
    escola_id=NULLIF(:'school','')::uuid, current_escola_id=NULLIF(:'school','')::uuid,
    deleted_at=NULL
WHERE user_id=:'uid'::uuid
RETURNING user_id;
INSERT INTO public.escola_users(escola_id,user_id,role,papel)
SELECT NULLIF(:'school','')::uuid, :'uid'::uuid,'staff','secretaria'
WHERE NULLIF(:'school','') IS NOT NULL
ON CONFLICT DO NOTHING;
COMMIT;
""", label="Replay Auth Fixture " + label, role=role, school=school, uid=uid)
    assert affected == uid, ("real Auth profile missing", label)
    session = ok(http("/auth/v1/token?grant_type=password", anon, None, {
        "email": email, "password": password
    }), "GoTrue password session " + label)
    assert session["user"]["id"] == uid and session.get("access_token"), label
    return uid, session["access_token"]

uid_a, token_a = create_user("alpha", a)
uid_b, token_b = create_user("beta", b)
uid_global, token_global = create_user("global", role="super_admin")
uid_revoked, token_revoked = create_user("revoked", role="super_admin")

# Positive controls prevent a broken API or empty RLS result passing.
for own, other, own_uid, other_uid, token in (
    (a,b,uid_a,uid_b,token_a), (b,a,uid_b,uid_a,token_b)
):
    schools = ok(http("/rest/v1/escolas?select=id&id=in.(" + own + "," + other + ")",
                      anon, token, method="GET"), "school RLS")
    assert {x["id"] for x in schools} == {own}, ("school RLS isolation", schools)
    rows = ok(rpc(token, "tenant_profiles_by_ids", {"p_user_ids":[own_uid,other_uid]}), "tenant RPC")
    assert {x["user_id"] for x in rows} == {own_uid}, ("tenant RPC isolation", own_uid)
    assert rows[0]["role"] == "secretaria", "trusted profile role"
    ok(rpc(token, "klasse_touch_presence", {}), "presence touch")

    # Both direct privilege escalation and cross-school writes must be denied
    # or update zero rows. Re-read with the owner to prove no effect.
    code, _ = http("/rest/v1/profiles?user_id=eq." + own_uid, anon, token,
                   {"role":"super_admin"}, "PATCH")
    assert code in (200,204,400,401,403), ("profile escalation response", code)
    assert sql("SELECT role::text FROM public.profiles WHERE user_id=:'uid'::uuid;", uid=own_uid) == "secretaria"
    code, _ = http("/rest/v1/escolas?id=eq." + other, anon, token, {"nome":"Forbidden mutation"}, "PATCH")
    assert code in (200,204,400,401,403), ("cross-school mutation response", code)
    assert sql("SELECT nome FROM public.escolas WHERE id=:'id'::uuid;", id=other) != "Forbidden mutation"

    deny(rpc(token,"klasse_admin_active_users",{"p_limit":0}), "tenant global presence")
    for section in ("billing","academic","usage","infra"):
        deny(rpc(token,"klasse_command_center_report",{"p_section":section}), "tenant global report")

active = ok(rpc(token_global, "klasse_admin_active_users", {"p_limit":50,"p_search":"Replay Auth Fixture"}), "global presence")
assert {uid_a,uid_b}.issubset({row["user_id"] for row in active["items"]}), "positive presence"
for section, required in (("billing","mrr"),("academic","items"),("usage","ranking"),("infra","dbBytes")):
    report = ok(rpc(token_global,"klasse_command_center_report",{"p_section":section}), "global " + section)
    assert isinstance(report,dict) and required in report, ("global report shape",section)

# A previously valid token must no longer authorize a soft-deleted profile.
ok(rpc(token_revoked,"klasse_command_center_report",{"p_section":"billing"}), "pre-revocation positive")
sql("UPDATE public.profiles SET deleted_at=now() WHERE user_id=:'uid'::uuid;", uid=uid_revoked)
deny(rpc(token_revoked,"klasse_admin_active_users",{"p_limit":0}), "revoked presence")
for section in ("billing","academic","usage","infra"):
    deny(rpc(token_revoked,"klasse_command_center_report",{"p_section":section}), "revoked report")

print("PASS: real GoTrue sessions, positive/negative tenant RLS, cross-tenant RPCs and writes, metadata escalation, global reports and revoked profile")
