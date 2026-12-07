"""HTTP recovery gate against disposable local GoTrue, PostgREST and the KLASSE Next app.
No hosted project, actual recipient, production key or historical migration replay.
"""
import concurrent.futures
import json
import os
import secrets
import subprocess
import time
import uuid
from urllib import error, request
from urllib.parse import urlparse

s = json.loads(subprocess.check_output(["supabase","status","-o","json"], text=True))
base, db = s["API_URL"], s["DB_URL"]
app = os.environ["RECOVERY_TEST_APP"]
for url in (base, db, app):
    assert urlparse(url).hostname in {"127.0.0.1","localhost","::1"}, "non-local target"
anon, service = s["ANON_KEY"], s["SERVICE_ROLE_KEY"]

def sql(query):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",query],text=True).strip()

def req(url, method="GET", body=None, headers=None):
    h = {"Content-Type":"application/json", **(headers or {})}
    q = request.Request(url, data=None if body is None else json.dumps(body).encode(), headers=h, method=method)
    try:
        with request.urlopen(q,timeout=90) as response:
            raw = response.read()
            return response.status, json.loads(raw) if "application/json" in response.headers.get("Content-Type","") and raw else None, response.headers
    except error.HTTPError as exc:
        raw = exc.read()
        try: payload=json.loads(raw)
        except (ValueError,UnicodeDecodeError): payload=None
        return exc.code,payload,exc.headers

def auth(path, body=None, token=anon, key=anon, method="POST"):
    return req(base+"/auth/v1/"+path,method,body,{"apikey":key,"Authorization":"Bearer "+token})[:2]

def rpc(token):
    return req(base+"/rest/v1/rpc/klasse_password_rotation_status","POST",{},{"apikey":anon,"Authorization":"Bearer "+token})[:2]

def probe(token):
    return req(base+"/rest/v1/recovery_probe",headers={"apikey":anon,"Authorization":"Bearer "+token})[:2]

def user(pending=False):
    email="recovery-"+uuid.uuid4().hex+"@example.invalid"
    pw=secrets.token_urlsafe(24)+"Aa!1"
    args={"email":email,"password":pw,"email_confirm":True}
    if pending: args["app_metadata"]={"password_rotation_id":str(uuid.uuid4())}
    code,data=auth("admin/users",args,service,service)
    assert code in (200,201), ("create",code)
    return str(uuid.UUID((data.get("user") or data)["id"])),email,pw

def login(email,pw):
    return auth("token?grant_type=password",{"email":email,"password":pw})

def generate(email):
    code,data=auth("admin/generate_link",{"type":"recovery","email":email,"redirect_to":app+"/reset-password"},service,service)
    assert code==200, ("generate",code)
    return (data.get("properties") or data)["hashed_token"]

def submit(token,pw,origin=app,cookie=None):
    headers={"Origin":origin}
    if cookie: headers["Cookie"]=cookie
    code,data,_=req(app+"/api/auth/password-rotation","POST",{"mode":"recovery","next":pw,"tokenHash":token},headers)
    return code,data

def good(result):
    code,data=result
    assert code==200 and data and data.get("reauthenticate") is True and data.get("revocationConfirmed") is True, ("reset",code,(data or {}).get("error"))

def denied(result):
    code,_=result
    assert 400<=code<500, ("expected rejection",code)

def stale(token):
    code,data=rpc(token)
    assert code==200 and data and data["session_stale"] is True, ("stale JWT",code)
    code,_=probe(token)
    assert 400<=code<500, ("data-plane revoke",code)

assert sql("select current_setting('server_version_num')::int/10000")=="17"
uid,email,pw=user()
code,old=login(email,pw)
assert code==200, ("old login",code)
code,old2=login(email,pw)
assert code==200, ("second login",code)
assert probe(old["access_token"])[0]==200
token=generate(email)
newpw=secrets.token_urlsafe(24)+"Aa!1"
# GET/HEAD visits cannot submit or exchange a fragment. Do not put a live token in an HTTP URL.
for method in ("GET", "HEAD", "GET"):
    code,_,headers=req(app+"/reset-password",method)
    assert code==200, ("reset page",method,code)
    assert "no-store" in headers.get("Cache-Control",""), ("cache header missing",method,headers.get("Cache-Control"))
    assert headers.get_all("Referrer-Policy")==["no-referrer"], ("referrer policy",method,headers.get_all("Referrer-Policy"))
    assert "noindex" in headers.get("X-Robots-Tag",""), ("robots header missing",method)
code,_,headers=req(app+"/api/auth/password-rotation")
assert code==405, ("GET must not redeem",code)
assert headers.get_all("Referrer-Policy")==["no-referrer"], ("API referrer policy",headers.get_all("Referrer-Policy"))
code,_,headers=req(app+"/api/auth/password-rotation","POST",{"mode":"recovery","next":"weak","tokenHash":token},{"Origin":app})
assert code==400, ("weak password",code)
assert headers.get_all("Referrer-Policy")==["no-referrer"], ("API error referrer policy",headers.get_all("Referrer-Policy"))
assert "no-store" in headers.get("Cache-Control",""), "API error cache header missing"
print("PASS HTTP: no-referrer, no-store and noindex on scanner GET/HEAD and recovery API",flush=True)
denied(submit(token,"weak"))
denied(submit(token,newpw,"https://untrusted.invalid"))
denied(submit("x"*64,newpw))
good(submit(token,newpw))
denied(submit(token,newpw))
assert login(email,pw)[0] in (400,401,403)
assert login(email,newpw)[0]==200
for session in (old,old2):
    stale(session["access_token"])
    code,_=auth("token?grant_type=refresh_token",{"refresh_token":session["refresh_token"]})
    assert 400<=code<500, ("refresh revoked",code)
print("PASS HTTP: scanner GET, cross-origin, weak/invalid proof, one-use, password change, old JWT and refresh rejection",flush=True)

# Pending rotation uses existing authority and must remove the generation atomically.
uid,email,pw=user(True)
code,old=login(email,pw)
assert code==200
code,state=rpc(old["access_token"])
assert code==200 and state["required"] is True
token=generate(email)
newpw=secrets.token_urlsafe(24)+"Aa!1"
good(submit(token,newpw))
code,fresh=login(email,newpw)
assert code==200
code,state=rpc(fresh["access_token"])
assert code==200 and state["required"] is False and state["session_stale"] is False
stale(old["access_token"])
print("PASS HTTP: compulsory rotation and old-session rejection",flush=True)

# A second submission must never win concurrently.
uid,email,pw=user()
token=generate(email)
pw1,pw2=[secrets.token_urlsafe(24)+"Aa!1" for _ in range(2)]
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    results=list(pool.map(lambda candidate:submit(token,candidate),(pw1,pw2)))
assert sum(code==200 for code,_ in results)==1, ("concurrent outcomes",[code for code,_ in results])
assert sum(login(email,candidate)[0]==200 for candidate in (pw1,pw2))==1
print("PASS HTTP: concurrent single-use recovery",flush=True)

# Expiry is tested by aging only the disposable fixture, not by changing project policy.
uid,email,pw=user()
token=generate(email)
sql("update auth.users set recovery_sent_at=now()-interval '2 days' where id='"+uid+"'")
denied(submit(token,secrets.token_urlsafe(24)+"Aa!1"))
assert login(email,pw)[0]==200
print("PASS HTTP: expired recovery token leaves old password intact",flush=True)
