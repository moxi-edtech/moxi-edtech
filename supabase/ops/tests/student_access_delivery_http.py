"""Signed JWT/PostgREST and GoTrue on disposable PG17, no provider network calls."""
import concurrent.futures
import json
import secrets
import subprocess
import uuid
from urllib import error, request
from urllib.parse import urlparse

env = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base, db = env["API_URL"], env["DB_URL"]
for address in (base, db):
    assert urlparse(address).hostname in ("localhost", "127.0.0.1", "::1")
anon, service = env["ANON_KEY"], env["SERVICE_ROLE_KEY"]

def sql(query):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",query],text=True).strip()

def http(path, token, body=None, method="POST", key=anon):
    req=request.Request(base+path, data=None if body is None else json.dumps(body).encode(),
        method=method,headers={"apikey":key,"Authorization":"Bearer "+token,"Content-Type":"application/json","Prefer":"return=representation"})
    try:
        with request.urlopen(req,timeout=30) as response:
            raw=response.read()
            return response.status,json.loads(raw) if raw else None
    except error.HTTPError as exc:
        raw=exc.read()
        return exc.code,json.loads(raw) if raw else None

def uid():
    return str(uuid.uuid4())

def create(email, school=None, marker=None):
    password=secrets.token_urlsafe(28)+"Aa!1"
    status,res=http("/auth/v1/admin/users",service,{
        "email":email,"password":password,"email_confirm":True,
        "user_metadata":{"nome":"Synthetic",**({"escola_id":school} if school else {})},
        "app_metadata":marker or {}},key=service)
    assert status in (200,201),status
    return (res.get("user") or res)["id"], password

def login(email,password):
    status,res=http("/auth/v1/token?grant_type=password",anon,{"email":email,"password":password})
    assert status==200,status
    return res["access_token"]

def rpc(name,token,body,key=anon):
    return http("/rest/v1/rpc/"+name,token,body,key=key)

def deny(result):
    assert 400<=result[0]<500,result[0]

def release(token,school,ids,channel):
    return rpc("request_liberar_acesso",token,{"p_escola_id":school,"p_aluno_ids":ids,"p_canal":channel})

assert sql("select current_setting('server_version_num')::int / 10000")=="17"
a,b=uid(),uid()
sql(f"insert into public.escolas(id,nome,login_sigla) values('{a}','Delivery A','DLVA'),('{b}','Delivery B','DLVB')")
def operator(school,role):
    email=f"{uid()}@example.invalid"
    user,pw=create(email,school)
    sql(f"update public.profiles set role='{role}' where user_id='{user}'; insert into public.escola_users(escola_id,user_id,papel) values('{school}','{user}','{role}')")
    return login(email,pw)

admin=operator(a,"admin_escola")
secretary=operator(a,"secretaria")
foreign=operator(b,"secretaria")
professor=operator(a,"professor")
financial_admin=operator(a,"admin_financeiro")
p,w,e,f,n,recovery,quota1,quota2=[uid() for _ in range(8)]
for index,(student,school) in enumerate(((p,a),(w,a),(e,a),(f,b),(n,a),(recovery,a),(quota1,a),(quota2,a))):
    process=f"DLV{index}{uuid.uuid4().hex[:8]}"
    sql(f"insert into public.alunos(id,escola_id,numero_processo,nome,bi_numero,email,responsavel_contato) values('{student}','{school}','{process}','Synthetic','BI{index}','{student}@example.invalid','900000000')")
sql(f"update public.alunos set bi_numero=null,email=null,responsavel_contato=null where id='{n}'; update public.alunos set bi_numero=null where id in ('{w}','{e}'); update public.alunos set acesso_liberado=true where id='{recovery}'")

def bind(student):
    args={"p_escola_id":a,"p_aluno_id":student,"p_user_id":None}
    status,res=rpc("student_access_identity_v1",service,args,service)
    assert status==200 and res["user_id"] is None,(status,res)
    email=res["email"]
    user,pw=create(email,marker={"student_access_aluno_id":student,"student_access_school_id":a})
    return user,email,pw,{**args,"p_user_id":user}

# Print: one result, no notification, no early state; actual Auth binding & login.
status,rows=release(admin,a,[p,p,f],"print")
assert status==200 and len(rows)==1 and rows[0]["aluno_id"]==p and not rows[0]["enfileirado"] and rows[0]["codigo_ativacao"] is None,(status,rows)
assert sql(f"select count(*) from public.outbox_notificacoes where aluno_id='{p}'")=="0"
assert sql(f"select acesso_liberado from public.alunos where id='{p}'")=="f"
pu,pe,pp,pargs=bind(p)
for _ in range(2):
    status,res=rpc("student_access_identity_v1",service,pargs,service)
    assert status==200 and res["user_id"]==pu,status
assert login(pe,pp)
assert sql(f"select count(*) from public.alunos where id='{p}' and acesso_liberado and usuario_auth_id='{pu}' and profile_id='{pu}'")=="1"
for operator_token in (secretary, financial_admin):
    student=uid()
    sql(f"insert into public.alunos(id,escola_id,numero_processo,nome) values('{student}','{a}','DLV{uuid.uuid4().hex[:12]}','Synthetic')")
    status,rows=release(operator_token,a,[student],"print")
    assert status==200 and len(rows)==1 and not rows[0]["enfileirado"],status
    user,email,password,args=bind(student)
    status,res=rpc("student_access_identity_v1",service,args,service)
    assert status==200 and res["user_id"]==user,status
    assert login(email,password)
    assert sql(f"select count(*) from public.outbox_notificacoes where aluno_id='{student}'")=="0"
assert release(secretary,a,[n],"print")[0]==200
deny(release(foreign,a,[n],"print"))
deny(release(professor,a,[n],"print"))
print("PASS print: secretary + financial admin signed JWT, exact scope, no outbox, GoTrue binding, real login, repeated binding")

# Concurrent independent signed sessions converge on one event and one notification.
for channel,student in (("whatsapp",w),("email",e)):
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        outcomes=list(pool.map(lambda token: release(token,a,[student,student],channel),(secretary,financial_admin)))
    assert all(status==200 and len(rows)==1 and rows[0]["enfileirado"] and rows[0]["codigo_ativacao"] is None for status,rows in outcomes),outcomes
    assert outcomes[0][1][0]["request_id"]==outcomes[1][1][0]["request_id"],outcomes
    assert sql(f"select count(*) from public.outbox_notificacoes where aluno_id='{student}' and canal='{channel}'")=="1"
    assert sql(f"select count(*) from public.outbox_events where payload->>'aluno_id'='{student}' and payload->>'canal'='{channel}'")=="1"
    assert sql(f"select count(*) from public.alunos where id='{student}' and not acesso_liberado and codigo_ativacao is not null and usuario_auth_id is null")=="1"
    # No external send. Simulate only the provider acknowledgement to test DB
    # lifecycle, then create and bind the Auth identity as the real service does.
    digest="a"*64
    delivery=sql(f"select id from public.outbox_notificacoes where aluno_id='{student}' and canal='{channel}'")
    dest=student+"@example.invalid" if channel=="email" else "900000000"
    claim={"p_escola_id":a,"p_aluno_id":student,"p_delivery_id":delivery,"p_token_hash":digest}
    deny(rpc("consume_student_access_invitation_v1",service,claim,service))
    sql(f"update public.outbox_notificacoes set status='sent',sent_at=now(),destino='{dest}',payload=payload||jsonb_build_object('activation_version',2,'token_hash','{digest}') where id='{delivery}'")
    deny(rpc("consume_student_access_invitation_v1",secretary,claim))
    deny(rpc("consume_student_access_invitation_v1",service,{**claim,"p_token_hash":"b"*64},service))
    deny(rpc("consume_student_access_invitation_v1",service,{**claim,"p_escola_id":b},service))
    field="email" if channel=="email" else "responsavel_contato"
    sql(f"update public.alunos set {field}='changed@example.invalid' where id='{student}'")
    deny(rpc("consume_student_access_invitation_v1",service,claim,service))
    sql(f"update public.alunos set {field}='{dest}' where id='{student}'")
    sql(f"update public.outbox_notificacoes set created_at=now()-interval '8 days' where id='{delivery}'")
    deny(rpc("consume_student_access_invitation_v1",service,claim,service))
    sql(f"update public.outbox_notificacoes set created_at=now() where id='{delivery}'")
    status,rows=release(secretary,a,[student],channel)
    assert status==200 and len(rows)==1 and not rows[0]["enfileirado"]
    # Both channels can have valid invitations; the first redemption invalidates the others.
    other="email" if channel=="whatsapp" else "whatsapp"
    assert release(secretary,a,[student],other)[0]==200
    other_id=sql(f"select id from public.outbox_notificacoes where aluno_id='{student}' and canal='{other}'")
    other_dest=student+"@example.invalid" if other=="email" else "900000000"
    sql(f"update public.outbox_notificacoes set status='sent',sent_at=now(),destino='{other_dest}',payload=payload||jsonb_build_object('activation_version',2,'token_hash','{digest}') where id='{other_id}'")
    other_claim={**claim,"p_delivery_id":other_id}
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        consumed=list(pool.map(lambda body: rpc("consume_student_access_invitation_v1",service,body,service),(claim,other_claim)))
    assert sum(200<=status<300 for status,_ in consumed)==1,consumed
    deny(rpc("consume_student_access_invitation_v1",service,claim,service))
    deny(rpc("consume_student_access_invitation_v1",service,other_claim,service))
    user,email,password,args=bind(student)
    status,res=rpc("student_access_identity_v1",service,args,service)
    assert status==200 and res["user_id"]==user,status
    assert login(email,password)
    assert sql(f"select count(*) from public.alunos where id='{student}' and acesso_liberado and usuario_auth_id='{user}' and profile_id='{user}'")=="1"
    print("PASS "+channel+": concurrent signed JWTs, one invitation, simulated acknowledgement, GoTrue binding and login")
for channel in ("email","whatsapp"):
    assert release(secretary,a,[n],channel)==(200,[])
    deny(release(foreign,a,[w],channel))
    deny(release(professor,a,[w],channel))
assert release(admin,a,[recovery],"print")[0]==200
ru,re,rp,rargs=bind(recovery)
status,res=rpc("student_access_identity_v1",service,rargs,service)
assert status==200 and res["user_id"]==ru
assert login(re,rp)
deny(rpc("liberar_acesso_alunos_v2",admin,{"p_escola_id":a,"p_aluno_ids":[n],"p_canal":"whatsapp"}))
deny(http(f"/rest/v1/alunos?id=eq.{n}",admin,{"acesso_liberado":True},method="PATCH"))
deny(http(f"/rest/v1/alunos?id=eq.{n}",admin,{"codigo_ativacao":"INVALID"},method="PATCH"))
assert sql(f"select acesso_liberado from public.alunos where id='{n}'")=="f"
deny(release(admin,a,[n],"invalid"))
status,_=http("/auth/v1/logout?scope=local",secretary)
assert status in (200,204)
deny(release(secretary,a,[n],"print"))
# A single remaining seat must be honoured by two concurrent service binds.
used=int(sql(f"select count(*) from public.alunos where escola_id='{a}' and acesso_liberado"))
sql(f"update public.app_plan_limits set max_alunos={used+1} where plan='essencial'")
q1=bind(quota1);q2=bind(quota2)
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    outcomes=list(pool.map(lambda entry: rpc("student_access_identity_v1",service,entry[3],service),(q1,q2)))
assert sum(status==200 for status,_ in outcomes)==1,outcomes
assert any(status>=400 and res.get("message")=="PLAN_LIMIT" for status,res in outcomes),outcomes
assert int(sql(f"select count(*) from public.alunos where escola_id='{a}' and acesso_liberado"))==used+1
print("PASS cross-tenant, professor, direct writes, revoked session, recovery and concurrent final quota")
