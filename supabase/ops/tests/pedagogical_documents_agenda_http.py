"""Real signed JWT domain smoke in EMPTY local Supabase. No hosted credentials.
Covers agenda/reservation/publication scope and revocation, NOT full PDF, Storage or annual-chain certification.
"""
import hashlib,io,json,secrets,subprocess,time,uuid,zipfile
from concurrent.futures import ThreadPoolExecutor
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
def object_http(path,token,body=None,method="GET",mime="application/octet-stream",key=None):
 req=request.Request(base+"/storage/v1"+path,data=body,method=method,
 headers={"apikey":key or anon,"Authorization":"Bearer "+token,"Content-Type":mime})
 try:
  with request.urlopen(req,timeout=30) as res:return res.status,res.read()
 except error.HTTPError as exc:return exc.code,exc.read()
def binary_ok(result):
 code,value=result
 assert 200<=code<300,("Storage status",code)
 return value
def binary_deny(result):
 code,_=result
 assert 400<=code<500,("Storage operation unexpectedly allowed",code)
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
INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel) VALUES('{school}','{actor}','k12','diretor_pedagogico');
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
# Independent GoTrue sessions in the disposable project only. The negative
# control has the same school claim but no membership in that school.
def parity_session(is_director):
 address="parity-"+uuid.uuid4().hex+"@example.invalid"
 secret=secrets.token_urlsafe(32)+"Aa!1"
 created=http("/auth/v1/admin/users",service,{"email":address,"password":secret,"email_confirm":True,"app_metadata":{"escola_id":school}},key=service)
 assert created[0] in (200,201),created[0]
 uid=str(uuid.UUID((created[1].get("user") or created[1])["id"]))
 if is_director:
  sql(f"""INSERT INTO public.profiles(user_id,role) VALUES('{uid}','admin_financeiro');
  INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel) VALUES('{school}','{uid}','k12','admin_financeiro');""")
 else:
  sql(f"INSERT INTO public.profiles(user_id,role) VALUES('{uid}','professor')")
 status,session=http("/auth/v1/token?grant_type=password",anon,{"email":address,"password":secret})
 assert status==200 and session["user"]["id"]==uid
 signed=session["access_token"]
 assert len(signed.split("."))==3 and signed!=token
 return uid,signed

dg_id,dg_token=parity_session(True)
negative_id,negative_token=parity_session(False)
assert len({actor,dg_id,negative_id})==3
dg=ok(rpc("klasse_institutional_membership_authority",dg_token,{"p_school":school}))
assert dg and dg["user_id"]==dg_id and dg["school_id"]==school
assert dg["membership_role"]=="admin_financeiro" and dg["portal"]==authority["portal"]=="operacoes"
assert "finance.summary" in dg["capabilities"] and "finance.summary" not in authority["capabilities"]
assert ok(rpc("klasse_institutional_membership_authority",negative_token,{"p_school":school})) is None
for control in (dg_token,negative_token):
 assert ok(rpc("klasse_institutional_membership_authority",control,{"p_school":other})) is None
 status,problem=rpc("klasse_pedagogical_occupancy_v1",control,{"p_school":school,"p_year":year,"p_page":1,"p_size":1})
 assert status==403 and problem.get("code")=="42501" and problem.get("message")=="PEDAGOGICAL_OCCUPANCY_FORBIDDEN",status
print("PASS independent DG, DP and nonmember JWT sessions, financial capability separation and DP-only occupancy denial")

event={"p_school":school,"p_year":year,"p_title":"Synthetic academic meeting","p_description":None,"p_start":"2026-10-12T09:00:00Z","p_end":None,"p_audience":"professores"}
created=ok(rpc("klasse_pedagogical_agenda_event_v1",token,event))
assert created["escola_id"]==school
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE entity_id='{created['id']}' AND actor_id='{actor}'")=="1"
page=ok(rpc("klasse_pedagogical_agenda_page_v1",token,{"p_school":school,"p_year":year,"p_offset":0}))
assert created["id"] in {r["id"] for r in page["items"]}
assert created["id"] in {r["id"] for r in ok(http("/rest/v1/events?select=id",token,method="GET"))}
deny(rpc("klasse_pedagogical_agenda_event_v1",token,{**event,"p_school":other}))
deny(http("/rest/v1/events",token,{"escola_id":school,"titulo":"Bypass","inicio_at":event["p_start"],"publico_alvo":"todos"}))
classes=ok(rpc("klasse_pedagogical_document_classes_v1",token,{"p_school":school,"p_year":year,"p_offset":0}))
assert turma in {r["id"] for r in classes["items"]}
occupancy=ok(rpc("klasse_pedagogical_occupancy_v1",token,{"p_school":school,"p_year":year,"p_page":1,"p_size":1}))
assert occupancy["total"]==3 and len(occupancy["items"])==1
period=sql(f"SELECT id FROM public.periodos_letivos WHERE escola_id='{school}' AND ano_letivo_id='{year}' AND numero=1 LIMIT 1")
# Concurrent real HTTP reservations share a single run; only the worker can claim.
closure={"p_school":school,"p_year":year,"p_kind":"fechar_trimestre","p_period":period,"p_turmas":[],"p_motivo":None}
with ThreadPoolExecutor(max_workers=2) as pool:
 closures=list(pool.map(lambda _:ok(rpc("klasse_pedagogical_closure_reserve_v1",token,closure)),range(2)))
assert closures[0]["run_id"]==closures[1]["run_id"]
run_id=closures[0]["run_id"]
claim_body={"p_school":school,"p_run":run_id,"p_actor":actor}
assert ok(rpc("klasse_pedagogical_closure_verify_v1",token,{"p_school":school,"p_run":run_id})) is True
deny(rpc("klasse_trusted_closure_claim_v1",token,claim_body))
deny(rpc("klasse_pedagogical_closure_reserve_v1",token,{**closure,"p_school":other}))
with ThreadPoolExecutor(max_workers=2) as pool:
 claimed=list(pool.map(lambda _:ok(http("/rest/v1/rpc/klasse_trusted_closure_claim_v1",service,claim_body,key=service)),range(2)))
assert sorted(claimed)==[False,True],claimed
rows=ok(http(f"/rest/v1/fechamento_academico_jobs?run_id=eq.{run_id}&select=run_id,estado,executor_user_id",token,method="GET"))
assert len(rows)==1 and rows[0]["executor_user_id"]==actor
job_path=f"/rest/v1/fechamento_academico_jobs?run_id=eq.{run_id}&select=run_id"
step_path=f"/rest/v1/fechamento_academico_job_steps?run_id=eq.{run_id}&select=etapa,status"
write_queue={**claim_body,"p_operation":"state","p_payload":{"estado":"CLOSING_PERIOD"}}
deny(rpc("klasse_trusted_closure_queue_write_v1",token,write_queue))
ok(http("/rest/v1/rpc/klasse_trusted_closure_queue_write_v1",service,write_queue,key=service))
ok(http("/rest/v1/rpc/klasse_trusted_closure_queue_write_v1",service,
   {**claim_body,"p_operation":"step","p_payload":{"etapa":"CLOSING_PERIOD","status":"STARTED"}},key=service))
assert ok(http(step_path,token,method="GET"))==[{"etapa":"CLOSING_PERIOD","status":"STARTED"}]
assert ok(http(job_path,negative_token,method="GET"))==[]
assert ok(http(step_path,negative_token,method="GET"))==[]
# A live competing annual close must not start while the trimester is claimed.
deny(rpc("klasse_pedagogical_closure_reserve_v1",token,{**closure,"p_kind":"fechar_ano","p_period":None}))
print("PASS real signed JWT closure reservation, concurrent idempotence, worker-only CAS and competing annual exclusion (not annual execution)")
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
# Real Storage HTTP with synthetic bytes, never direct storage.objects DML.
for bucket in ("pautas_zip","pautas_oficiais_fechadas"):
 ok(http("/storage/v1/bucket",service,{"id":bucket,"name":bucket,"public":False},key=service))
# A valid blank PDF with padding: functional byte delivery, not legal document proof.
pdf=bytearray(b"%PDF-1.4\n%"+b"x"*900+b"\n")
offsets=[0]
for number,obj in enumerate((b"<< /Type /Catalog /Pages 2 0 R >>",b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>"),1):
 offsets.append(len(pdf));pdf.extend(str(number).encode()+b" 0 obj\n"+obj+b"\nendobj\n")
xref=len(pdf);pdf.extend(b"xref\n0 4\n0000000000 65535 f \n")
for offset in offsets[1:]:pdf.extend(f"{offset:010d} 00000 n \n".encode())
pdf.extend(f"trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode())
pdf=bytes(pdf)
pdf_path=claim["pdf_path"]
binary_ok(object_http("/object/pautas_oficiais_fechadas/"+pdf_path,service,pdf,"POST","application/pdf",service))
ok(rpc("pauta_lote_publicacao_v1",token,{**publication,"p_action":"confirm","p_token":claim["token"]}))
checksum=hashlib.sha256(pdf).hexdigest()
zip_path=f"{school}/{job['job_id']}/documentos_oficiais_trimestral.zip"
manifest_path=f"{school}/{job['job_id']}/manifest.json"
archive=io.BytesIO()
with zipfile.ZipFile(archive,"w",zipfile.ZIP_DEFLATED) as bundle:bundle.writestr("synthetic.pdf",pdf)
zip_bytes=archive.getvalue();zip_hash=hashlib.sha256(zip_bytes).hexdigest()
binary_ok(object_http("/object/pautas_zip/"+zip_path,service,zip_bytes,"POST","application/zip",service))
binary_ok(object_http("/object/pautas_zip/"+manifest_path,service,b'{"synthetic":true}',"POST","application/json",service))
sql(f"""UPDATE public.pautas_lote_itens SET status='SUCCESS',pdf_path='{pdf_path}',checksum_sha256='{checksum}' WHERE job_id='{job['job_id']}';
UPDATE public.pautas_lote_jobs SET status='SUCCESS',zip_path='{zip_path}',manifest_path='{manifest_path}',zip_checksum_sha256='{zip_hash}',processed=1,success_count=1 WHERE id='{job['job_id']}';""")
assert hashlib.sha256(binary_ok(object_http("/object/pautas_zip/"+zip_path,token))).hexdigest()==zip_hash
assert binary_ok(object_http("/object/pautas_oficiais_fechadas/"+pdf_path,token))==pdf
ok(rpc("klasse_pedagogical_document_artifact_v1",token,{"p_school":school,"p_job":job["job_id"]}))
unknown=f"{school}/{job['job_id']}/unregistered.zip"
foreign=f"{other}/{job['job_id']}/foreign.zip"
for name in (unknown,foreign):
 binary_ok(object_http("/object/pautas_zip/"+name,service,zip_bytes,"POST","application/zip",service))
 binary_deny(object_http("/object/pautas_zip/"+name,token))
binary_deny(object_http("/object/pautas_zip/"+f"{school}/forged.zip",token,zip_bytes,"POST","application/zip"))
binary_deny(object_http("/object/pautas_zip/"+zip_path,token,b"forged","PUT","application/zip"))
deny(http("/storage/v1/object/pautas_zip",token,{"prefixes":[zip_path]},method="DELETE"))
assert binary_ok(object_http("/object/pautas_zip/"+zip_path,token))==zip_bytes
# A bearer URL would outlive JWT/session revocation. This read path must not mint one.
deny(http("/storage/v1/object/sign/pautas_zip/"+zip_path,token,{"expiresIn":3600}))
deny(http("/storage/v1/object/sign/pautas_oficiais_fechadas/"+pdf_path,token,{"expiresIn":3600}))
# Batch signing can return per-item failures in a successful HTTP envelope.
code,signed=http("/storage/v1/object/sign/pautas_zip",token,{"paths":[zip_path],"expiresIn":3600})
assert 400<=code<500 or (200<=code<300 and isinstance(signed,list) and len(signed)==1 and not signed[0].get("signedURL") and not signed[0].get("signedUrl") and not signed[0].get("signed_url")),("batch signing unexpectedly allowed",code)
assert ok(http("/storage/v1/object/list/pautas_zip",token,{"prefix":f"{school}/{job['job_id']}","limit":10}))==[]
for table,columns in (("alunos","numero_bi,responsavel_financeiro_nif"),("teachers","carga_contratual_minutos,numero_bi")):
 assert ok(http(f"/rest/v1/{table}?select={columns}",token,method="GET"))==[]
assert ok(http(f"/rest/v1/profiles?select=telefone&user_id=neq.{actor}",token,method="GET"))==[]
print("PASS real Storage PDF/ZIP bytes and checksum; unknown/foreign artifacts, raw PII, writes and bearer URL creation denied")
sql(f"""UPDATE public.escola_turma_polos SET polo_id='a1000000-0000-4000-8000-000000000002' WHERE escola_id='{school}' AND turma_id='{outside}';""")
deny(rpc("klasse_pedagogical_document_job_v1",token,{**reservation,"p_turmas":[outside]}))
deny(rpc("klasse_pedagogical_agenda_page_v1",token,{"p_school":school,"p_year":year,"p_offset":0}))
assert ok(http("/rest/v1/events?select=id",token,method="GET"))==[]
occupancy=ok(rpc("klasse_pedagogical_occupancy_v1",token,{"p_school":school,"p_year":year,"p_page":1,"p_size":1}))
assert occupancy["total"]==2 and all(row["id"]!=outside for row in occupancy["items"])
next_page=ok(rpc("klasse_pedagogical_occupancy_v1",token,{"p_school":school,"p_year":year,"p_page":2,"p_size":1}))
assert next_page["total"]==2 and len(next_page["items"])==len(occupancy["items"])==1
assert next_page["items"][0]["id"] not in {outside,occupancy["items"][0]["id"]}
assert ok(http(f"/rest/v1/fechamento_academico_jobs?run_id=eq.{run_id}&select=run_id",token,method="GET"))==[]
# Revocation uses the real session generated by GoTrue, while the signed token remains unchanged.
live_job=ok(rpc("klasse_pedagogical_document_job_v1",token,{**reservation,"p_tipo":"certificado","p_period":None}))
live_verify={**verify,"p_job":live_job["job_id"]}
assert ok(rpc("klasse_pedagogical_document_verify_v1",token,live_verify)) is True
# Restore the originally authorized scope before revocation, so disappearance
# of the closure is attributable to session loss rather than the polo fence.
sql(f"UPDATE public.escola_turma_polos SET polo_id='a1000000-0000-4000-8000-000000000001' WHERE escola_id='{school}' AND turma_id='{outside}'")
assert len(ok(http(f"/rest/v1/fechamento_academico_jobs?run_id=eq.{run_id}&select=run_id",token,method="GET")))==1
sql(f"DELETE FROM auth.sessions WHERE user_id='{actor}'")
assert ok(rpc("klasse_institutional_membership_authority",token,{"p_school":school})) is None
assert ok(http(f"/rest/v1/fechamento_academico_jobs?run_id=eq.{run_id}&select=run_id",token,method="GET"))==[]
deny(rpc("klasse_pedagogical_closure_reserve_v1",token,closure))
assert ok(rpc("klasse_pedagogical_document_verify_v1",token,live_verify)) is False
binary_deny(object_http("/object/pautas_zip/"+zip_path,token))
binary_deny(object_http("/object/pautas_oficiais_fechadas/"+pdf_path,token))
deny(rpc("pauta_lote_publicacao_v1",token,publication))
deny(rpc("klasse_pedagogical_agenda_event_v1",token,event))
deny(rpc("klasse_pedagogical_occupancy_v1",token,{"p_school":school,"p_year":year,"p_page":1,"p_size":1}))
second=ok(rpc("klasse_institutional_membership_authority",dg_token,{"p_school":school}))
assert second==dg
print("PASS DP revocation leaves the independent DG session intact")
print("PASS real canonical polo restriction and immediate DB-session revocation with unchanged signed JWT")
print("LIMIT: reduced PDF/readiness/rotation fixture; full hosted Storage and annual-chain homologation remain pending")
