"""Real signed JWT domain smoke in EMPTY local Supabase. No hosted credentials.
Covers agenda/reservation/publication scope and revocation, NOT full PDF, Storage or annual-chain certification.
"""
import json,secrets,subprocess,time,uuid
from urllib import request,error
from urllib.parse import urlparse
state=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base,db=state["API_URL"],state["DB_URL"]
assert urlparse(base).hostname in {"127.0.0.1","localhost","::1"}
assert urlparse(db).hostname in {"127.0.0.1","localhost","::1"}
anon,service=state["ANON_KEY"],state["SERVICE_ROLE_KEY"]
def sql(text):
 return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",text],text=True).strip()
def http(path,token,body=None,method="POST",key=None):
 req=request.Request(base+path,data=None if body is None else json.dumps(body).encode(),method=method,
 headers={"apikey":key or anon,"Authorization":"Bearer "+token,"Content-Type":"application/json","Prefer":"return=representation"})
 try:
  with request.urlopen(req,timeout=30) as res:
   raw=res.read();return res.status,json.loads(raw) if raw else None
 except error.HTTPError as exc:
  raw=exc.read();return exc.code,json.loads(raw) if raw else None
def rpc(name,token,body):return http("/rest/v1/rpc/"+name,token,body)
def ok(result):
 code,value=result
 assert 200<=code<300,("unexpected status",code,value)
 return value
def deny(result):
 code,value=result
 assert 400<=code<500 or (code==200 and value==[]),("unexpected authorization",code)
school="00000000-0000-4000-8000-000000000001"
other="00000000-0000-4000-8000-000000000002"
year="20000000-0000-4000-8000-000000000001"
turma="80000000-0000-4000-8000-000000000001"
outside="80000000-0000-4000-8000-000000000003"
email="pedagogical-"+uuid.uuid4().hex+"@example.invalid"
password=secrets.token_urlsafe(32)+"Aa!1"
user=ok(http("/auth/v1/admin/users",service,{"email":email,"password":password,"email_confirm":True,"app_metadata":{"escola_id":school}},key=service))
actor=str(uuid.UUID((user.get("user") or user)["id"]))
# Fixture identity setup only; business calls below use the signed actor JWT.
sql(f"""INSERT INTO public.profiles(user_id,role) VALUES('{actor}','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('{school}','{actor}','k12','diretor_pedagogico');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('{school}',true);
INSERT INTO cc_security.enforced_schools VALUES('{school}',true);
INSERT INTO public.escola_polos VALUES('a1000000-0000-4000-8000-000000000001','{school}',true),('a1000000-0000-4000-8000-000000000002','{school}',true);
INSERT INTO public.escola_user_polos VALUES('{school}','{actor}','a1000000-0000-4000-8000-000000000001');
INSERT INTO public.escola_turma_polos SELECT escola_id,id,ano_letivo,'a1000000-0000-4000-8000-000000000001'::uuid FROM public.turmas WHERE escola_id='{school}' AND session_id='{year}';
""")
login=ok(http("/auth/v1/token?grant_type=password",anon,{"email":email,"password":password}))
token=login["access_token"]
assert len(token.split("."))==3
for attempt in range(30):
 code,authority=rpc("klasse_institutional_membership_authority",token,{"p_school":school})
 if code==200:break
 time.sleep(1)
assert code==200 and authority["user_id"]==actor and authority["membership_role"]=="diretor_pedagogico"
assert {"calendar.manage","documents.academic.issue"}<=set(authority["capabilities"])
assert not any(c.startswith("finance") for c in authority["capabilities"])
assert ok(rpc("klasse_institutional_membership_authority",token,{"p_school":other})) is None
print("PASS genuine GoTrue login, live session, full academic role and foreign-school denial")
event={"p_school":school,"p_year":year,"p_title":"Synthetic academic meeting","p_description":None,"p_start":"2026-10-12T09:00:00Z","p_end":None,"p_audience":"professores"}
created=ok(rpc("klasse_pedagogical_agenda_event_v1",token,event))
assert created["escola_id"]==school
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE entity_id='{created['id']}' AND actor_id='{actor}'")=="1"
page=ok(rpc("klasse_pedagogical_agenda_page_v1",token,{"p_school":school,"p_year":year,"p_offset":0}))
assert created["id"] in {r["id"] for r in page["items"]}
deny(rpc("klasse_pedagogical_agenda_event_v1",token,{**event,"p_school":other}))
deny(http("/rest/v1/events",token,{"escola_id":school,"titulo":"Bypass","inicio_at":event["p_start"],"publico_alvo":"todos"}))
classes=ok(rpc("klasse_pedagogical_document_classes_v1",token,{"p_school":school,"p_year":year,"p_offset":0}))
assert turma in {r["id"] for r in classes["items"]}
occupancy=ok(rpc("klasse_pedagogical_occupancy_v1",token,{"p_school":school,"p_year":year,"p_page":1,"p_size":1}))
assert occupancy["total"]==3 and len(occupancy["items"])==1
period=sql(f"SELECT id FROM public.periodos_letivos WHERE escola_id='{school}' AND ano_letivo_id='{year}' AND numero=1 LIMIT 1")
reservation={"p_school":school,"p_year":year,"p_tipo":"trimestral","p_period":period,"p_turmas":[turma]}
job=ok(rpc("klasse_pedagogical_document_job_v1",token,reservation))
assert ok(rpc("klasse_pedagogical_document_job_v1",token,reservation))["job_id"]==job["job_id"]
verify={"p_school":school,"p_job":job["job_id"],"p_turma":turma}
assert ok(rpc("klasse_pedagogical_document_verify_v1",token,verify)) is True
assert ok(http("/rest/v1/pautas_lote_jobs?select=id",token,method="GET"))==[]
sql(f"UPDATE public.pautas_lote_itens SET status='PROCESSING' WHERE job_id='{job['job_id']}'")
publication={"p_job":job["job_id"],"p_school":school,"p_turma":turma,"p_period":period,"p_tipo":"trimestral","p_actor":actor,"p_action":"reserve"}
claim=ok(rpc("pauta_lote_publicacao_v1",token,publication))
assert claim["status"]=="PROCESSING" and claim["token"]
deny(rpc("pauta_lote_publicacao_v1",token,{**publication,"p_actor":"10000000-0000-4000-8000-000000000003"}))
print("PASS signed JWT agenda writer/audit/raw-write denial, scoped selectors, idempotent document reserve, private job metadata and canonical publication actor binding")
# Same tenant, new turma in another real canonical polo: no test.allowed_turma override.
sql(f"""UPDATE public.escola_turma_polos SET polo_id='a1000000-0000-4000-8000-000000000002' WHERE escola_id='{school}' AND turma_id='{outside}';""")
deny(rpc("klasse_pedagogical_document_job_v1",token,{**reservation,"p_turmas":[outside]}))
deny(rpc("klasse_pedagogical_agenda_page_v1",token,{"p_school":school,"p_year":year,"p_offset":0}))
occupancy=ok(rpc("klasse_pedagogical_occupancy_v1",token,{"p_school":school,"p_year":year,"p_page":1,"p_size":1}))
assert occupancy["total"]==2 and all(row["id"]!=outside for row in occupancy["items"])
# Revocation uses the real session generated by GoTrue, while the signed token remains unchanged.
sql(f"DELETE FROM auth.sessions WHERE user_id='{actor}'")
assert ok(rpc("klasse_institutional_membership_authority",token,{"p_school":school})) is None
assert ok(rpc("klasse_pedagogical_document_verify_v1",token,verify)) is False
deny(rpc("pauta_lote_publicacao_v1",token,publication))
deny(rpc("klasse_pedagogical_agenda_event_v1",token,event))
deny(rpc("klasse_pedagogical_occupancy_v1",token,{"p_school":school,"p_year":year,"p_page":1,"p_size":1}))
print("PASS real canonical polo restriction and immediate DB-session revocation with unchanged signed JWT")
print("LIMIT: reduced PDF/readiness/rotation fixture; full hosted Storage and annual-chain homologation remain pending")

