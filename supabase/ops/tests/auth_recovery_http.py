"""HTTP recovery gate against disposable local GoTrue, PostgREST and the KLASSE Next app.
No hosted project, actual recipient, production key or historical migration replay.
"""
import base64
import concurrent.futures
import hashlib
import hmac
import struct
import json
import os
import secrets
import subprocess
import time
import uuid
from urllib import error, request
from urllib.parse import urlparse, parse_qs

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

def submit(token,pw,origin=app,cookie=None,mfa_code=None):
    headers={"Origin":origin}
    if cookie: headers["Cookie"]=cookie
    body={"mode":"recovery","next":pw}
    if token is not None: body["tokenHash"]=token
    if mfa_code is not None: body["mfaCode"]=mfa_code
    code,data,_=req(app+"/api/auth/password-rotation","POST",body,headers)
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

# ConfirmationURL compatibility: actual GoTrue verification redirect, then the
# legacy SSR cookie contract and existing password update fallback.
class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def legacy_session(email,kind="recovery",target="/reset-password"):
    code,data=auth("admin/generate_link",{"type":kind,"email":email,"redirect_to":app+target},service,service)
    assert code==200, ("legacy generation",kind,code)
    props=data.get("properties") or data
    link=props["action_link"]
    assert urlparse(link).hostname in {"127.0.0.1","localhost"}, "unexpected verification host"
    try:
        request.build_opener(NoRedirect()).open(request.Request(link),timeout=30)
        raise AssertionError("missing legacy redirect")
    except error.HTTPError as exc:
        assert exc.code in (302,303,307), ("legacy status",exc.code)
        location=exc.headers.get("Location","")
    dest=urlparse(location)
    assert dest.hostname=="localhost" and dest.port==3100 and dest.path==target, "legacy redirect mismatch"
    values=parse_qs(dest.fragment)
    assert "access_token" in values and "refresh_token" in values, "legacy session fragment missing"
    access=values["access_token"][0]
    code,info=auth("user",token=access,method="GET")
    assert code==200, ("legacy session identity",code)
    session={"access_token":access,"refresh_token":values["refresh_token"][0],
             "expires_in":int(values.get("expires_in",["3600"])[0]),
             "expires_at":int(values.get("expires_at",[str(int(time.time())+3600)])[0]),
             "token_type":"bearer","user":info}
    encoded="base64-"+base64.urlsafe_b64encode(json.dumps(session,separators=(",",":")).encode()).decode().rstrip("=")
    key="sb-"+urlparse(base).hostname.split(".")[0]+"-auth-token"
    chunks=[encoded[i:i+3000] for i in range(0,len(encoded),3000)]
    cookie=key+"="+encoded if len(chunks)==1 else "; ".join(f"{key}.{i}={chunk}" for i,chunk in enumerate(chunks))
    return session,cookie

uid,email,pw=user()
legacy,cookie=legacy_session(email)
newpw=secrets.token_urlsafe(24)+"Aa!1"
code,data=submit(None,newpw,cookie=cookie)
assert code==200 and data.get("notRequired") is True and not data.get("sessionStale"), ("legacy ordinary recovery",code)
code,_=auth("user",{"password":newpw},legacy["access_token"],method="PUT")
assert code==200, ("legacy browser update",code)
assert login(email,newpw)[0]==200
print("PASS HTTP: existing ConfirmationURL recovery redirect, SSR session and browser fallback",flush=True)

uid,email,pw=user(True)
legacy,cookie=legacy_session(email)
newpw=secrets.token_urlsafe(24)+"Aa!1"
code,data=submit(None,newpw,cookie=cookie)
assert code==200 and data.get("reauthenticate") is True, ("legacy rotation recovery",code)
assert login(email,newpw)[0]==200
stale(legacy["access_token"])
print("PASS HTTP: existing ConfirmationURL compulsory recovery",flush=True)

invite_email="invite-"+uuid.uuid4().hex+"@example.invalid"
invite,cookie=legacy_session(invite_email,"invite","/redirect")
assert invite["user"]["email"]==invite_email, "invite identity mismatch"
assert probe(invite["access_token"])[0]==200, "invited session is not valid"
print("PASS HTTP: existing invite ConfirmationURL redirects to /redirect and creates valid Auth session",flush=True)

# Real TOTP enrollment + recovery, with no synthetic AAL claim or bypass.
def totp(secret):
    key=base64.b32decode(secret.upper()+"="*((-len(secret))%8))
    digest=hmac.new(key,struct.pack(">Q",int(time.time())//30),hashlib.sha1).digest()
    offset=digest[-1]&15
    return str((struct.unpack(">I",digest[offset:offset+4])[0]&0x7fffffff)%1000000).zfill(6)

def enroll(email,pw):
    code,session=login(email,pw)
    assert code==200, ("MFA login",code)
    access=session["access_token"]
    code,factor=auth("factors",{"factor_type":"totp","friendly_name":"Synthetic authenticator"},access)
    assert code in (200,201), ("MFA enroll",code)
    fid=factor["id"]
    secret=factor["totp"]["secret"]
    code,challenge=auth("factors/"+fid+"/challenge",{},access)
    assert code==200, ("MFA challenge",code)
    code,_=auth("factors/"+fid+"/verify",{"challenge_id":challenge["id"],"code":totp(secret)},access)
    assert code==200, ("MFA enrollment verification",code)
    return secret

uid,email,pw=user()
secret=enroll(email,pw)
newpw=secrets.token_urlsafe(24)+"Aa!1"
# Verify both legacy and branded paths cannot bypass a verified factor.
legacy,cookie=legacy_session(email)
code,data=submit(None,newpw,cookie=cookie)
assert code==403 and data.get("code")=="MFA_REQUIRED", ("legacy MFA missing",code)
code,data=submit(generate(email),newpw)
assert code==403 and data.get("code")=="MFA_REQUIRED", ("branded MFA missing",code)
bad=str((int(totp(secret))+1)%1000000).zfill(6)
code,data=submit(generate(email),newpw,mfa_code=bad)
assert code==403 and data.get("code")=="MFA_INVALID", ("bad MFA proof",code)
assert login(email,pw)[0]==200
# GoTrue may reject reuse of an enrollment TOTP within the same time step.
time.sleep(31-(int(time.time())%30))
token=generate(email)
good(submit(token,newpw,mfa_code=totp(secret)))
assert login(email,pw)[0] in (400,401,403)
assert login(email,newpw)[0]==200
denied(submit(token,newpw,mfa_code=totp(secret)))
print("PASS HTTP: real verified TOTP, legacy and branded MFA bypass denied, valid MFA recovery succeeds",flush=True)
