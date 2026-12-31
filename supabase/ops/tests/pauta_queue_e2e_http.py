"""Actual KLASSE POST -> real local Inngest -> PDF + ZIP -> KLASSE HTTP GET.
Uses genuine signed sessions and private Storage. No manual job status, no
prebuilt PDF, no mock worker, no production credentials. The source/readiness
fixture remains reduced, so this does NOT attest hosted queue provisioning.
"""
import base64
import hashlib
import io
import json
import os
import re
import secrets
import subprocess
import tempfile
import time
import uuid
import zipfile
from urllib.parse import unquote
from pathlib import Path
from urllib import error,request
from urllib.parse import parse_qs,urlparse

state=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base,db=state["API_URL"],state["DB_URL"]
app=os.environ["PAUTA_QA_APP"]
for url in (base,db,app):
 assert urlparse(url).hostname in {"127.0.0.1","localhost","::1"}
anon,service=state["ANON_KEY"],state["SERVICE_ROLE_KEY"]
school="00000000-0000-4000-8000-000000000001"
other="00000000-0000-4000-8000-000000000002"
year="20000000-0000-4000-8000-000000000001"
classes=["80000000-0000-4000-8000-000000000001","80000000-0000-4000-8000-000000000002"]
# Base isolated fixture intentionally stores legacy class identifiers.
# Assert their exact human translations independently of application code.
def expected_pauta_filename(turma):
 raw=sql(f"SELECT nome FROM public.turmas WHERE escola_id='{school}' AND id='{turma}'")
 expected={"ESG-8ª Classe-M-Z":"Pauta - 8ª Classe — Turma Z (Manhã).pdf",
           "ESG-8ª Classe-T-B":"Pauta - 8ª Classe — Turma B (Tarde).pdf"}
 assert raw in expected,("unexpected synthetic turma name",raw)
 return expected[raw]
def assert_pauta_filename(headers,turma):
 header=headers["Content-Disposition"]
 encoded=re.search(r"filename\*=UTF-8''([^;]+)",header,re.IGNORECASE)
 assert encoded and unquote(encoded.group(1))==expected_pauta_filename(turma),(header,expected_pauta_filename(turma))

outside="80000000-0000-4000-8000-000000000003"
class NoRedirect(request.HTTPRedirectHandler):
 def redirect_request(self,*args,**kwargs):return None
opener=request.build_opener(NoRedirect())
def sql(text):
 return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",text],text=True).strip()
def call(origin,path,method="GET",body=None,headers=None):
 req=request.Request(origin+path,data=None if body is None else json.dumps(body).encode(),method=method,
  headers={"Content-Type":"application/json",**(headers or {})})
 try:
  with opener.open(req,timeout=100) as response:return response.status,response.headers,response.read()
 except error.HTTPError as exc:return exc.code,exc.headers,exc.read()
def json_result(result,expected):
 status,headers,raw=result
 assert status==expected, ("HTTP",status,"expected",expected,raw.decode(errors="replace")[:400] if "json" in headers.get("Content-Type","") else "<non-json>")
 return json.loads(raw)
def supa(path,body=None,token=service,key=service,method="POST"):
 return call(base,path,method,body,{"Authorization":"Bearer "+token,"apikey":key})
def fixture_actor(s,role='diretor_pedagogico',student_id=None):
 assert role in ('diretor_pedagogico','aluno') and (student_id is None)==(role=='diretor_pedagogico')
 email="pauta-ci-"+uuid.uuid4().hex+"@example.invalid"
 password=secrets.token_urlsafe(32)+"Aa!1"
 status,_,raw=supa("/auth/v1/admin/users",{"email":email,"password":password,"email_confirm":True,"app_metadata":{"escola_id":s}})
 assert status in (200,201),status
 result=json.loads(raw)
 actor=str(uuid.UUID((result.get("user") or result)["id"]))
 sql(f"""INSERT INTO public.profiles(user_id,role,escola_id,current_escola_id,email) VALUES('{actor}','{role}','{s}','{s}','{email}');
 INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel) VALUES('{s}','{actor}','k12','{role}');""")
 if role=="diretor_pedagogico":
  sql(f"INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('{s}',true)")
 else:
  assert str(uuid.UUID(student_id))==student_id
  linked=sql(f"WITH x AS (UPDATE public.alunos SET profile_id='{actor}' WHERE id='{student_id}' AND escola_id='{s}' AND profile_id IS NULL RETURNING id) SELECT count(*) FROM x")
  assert linked=="1","synthetic student profile linkage"
 login=json_result(supa("/auth/v1/token?grant_type=password",{"email":email,"password":password},anon,anon),200)
 assert login["user"]["id"]==actor and len(login["access_token"].split("."))==3
 encoded="base64-"+base64.urlsafe_b64encode(json.dumps(login,separators=(",",":")).encode()).decode().rstrip("=")
 cookie_key="sb-"+urlparse(base).hostname.split(".")[0]+"-auth-token"
 chunks=[encoded[i:i+3000] for i in range(0,len(encoded),3000)]
 cookie=cookie_key+"="+encoded if len(chunks)==1 else "; ".join(f"{cookie_key}.{i}={c}" for i,c in enumerate(chunks))
 return actor,login["access_token"],cookie
def request_app(path,cookie,method="GET",body=None):
 return call(app,path,method,body,{"Cookie":cookie} if cookie else {})
def denied(result):
 status,_,_=result
 assert status in (400,401,403,404,409),("unexpected denial",status)

def verify_qr(pdf,artifact,partial):
 # Decode the real renderer output (all pages), not a generated expected QR.
 # The QR points only at the synthetic HTTPS origin. Never navigate there.
 with tempfile.TemporaryDirectory() as tmp:
  p=Path(tmp)/"sheet.pdf"; p.write_bytes(pdf)
  pages=len([x for x in subprocess.check_output(["pdftotext","-layout",str(p),"-"],text=True).split("\f") if x.strip()])
  assert pages>0
  urls=set()
  for i in range(1,pages+1):
   raster=Path(tmp)/"raster"
   subprocess.run(["pdftoppm","-f",str(i),"-l",str(i),"-singlefile","-r","150","-gray",str(p),str(raster)],check=True)
   urls.add(subprocess.check_output(["zbarimg","--quiet","--raw",str(raster.with_suffix(".pgm"))],text=True,stderr=subprocess.DEVNULL).strip())
 assert len(urls)==1,"all sheets must carry the same QR"
 qr=urlparse(urls.pop())
 assert qr.scheme=="https" and qr.netloc=="example.test" and not qr.fragment
 public_id=qr.path.rsplit("/",1)[1]; kind="parcial" if partial else "oficial"; prefix="p-" if partial else "o-"
 assert qr.path=="/documentos/pauta/"+public_id and public_id.startswith(prefix)
 proof=parse_qs(qr.query); assert set(proof)=={"v"} and len(proof["v"])==1
 path=artifact["pdf_path"]; parts=path.split("/")
 assert len(parts)==6 and parts[3]=="balcao"
 for x in parts[:3]+[parts[4],parts[5].removesuffix(".pdf")]:
  assert str(uuid.UUID(x))==x
 reservation=parts[5].removesuffix(".pdf")
 expected_id=parts[4] if partial else sql(f"SELECT id FROM public.pautas_oficiais WHERE pdf_path='{path}' AND status='SUCCESS'")
 assert str(uuid.UUID(expected_id))==expected_id
 assert public_id==prefix+expected_id
 assert proof["v"][0]==hashlib.sha256(f"klasse:pauta-verificacao:v1:{kind}:{expected_id}:{reservation}".encode()).hexdigest()
 public=json_result(request_app("/api/public"+qr.path+"?"+qr.query,""),200)
 checksum=hashlib.sha256(pdf).hexdigest()
 assert public["valid"] is True and public["pauta"]["estado"]==kind and public["pauta"]["checksum_sha256"]==checksum
 assert set(public["pauta"])=={"tipo","estado","escola","turma","ano","trimestre","emitido_em","checksum_sha256","publicado_para_alunos"}
 assert public["pauta"]["publicado_para_alunos"] is True,"official batch edition must publish the sealed own-student grades"
 json_result(request_app("/api/public"+qr.path+"?v="+"0"*64,""),404)
 status,_,html=request_app(qr.path+"?"+qr.query,"")
 assert status==200
 assert b"Consultar as minhas notas" in html,"official edition must offer individual consultation"
 receipt=sql(f"SELECT checksum_sha256||':'||roster_count FROM internal.pauta_aluno_edicoes_v1 WHERE pdf_path='{path}'")
 assert receipt==checksum+":1","exact sealed one-student roster and receipt"
 assert sql(f"SELECT count(*) FROM internal.pauta_aluno_notas_v1 WHERE pdf_path='{path}'")=="1"
 return kind,expected_id,proof["v"][0]

def consult(qr,jwt):
 kind,public_id,proof=qr
 return json_result(supa("/rest/v1/rpc/pauta_aluno_consulta_v1",{"p_kind":kind,"p_public_id":public_id,"p_proof":proof},jwt,anon),200)

def notes_page(qr,session):
 kind,public_id,proof=qr
 prefix="p-" if kind=="parcial" else "o-"
 return request_app("/documentos/pauta/"+prefix+public_id+"/notas?v="+proof,session)

actor,token,cookie=fixture_actor(school)
foreign_actor,foreign_token,foreign_cookie=fixture_actor(other)
student_a,student_a_token,student_a_cookie=fixture_actor(school,"aluno","a0000000-0000-4000-8000-000000000001")
student_b,student_b_token,student_b_cookie=fixture_actor(school,"aluno","a0000000-0000-4000-8000-000000000046")
sql(f"""INSERT INTO cc_security.enforced_schools VALUES('{school}',true);
 INSERT INTO public.escola_polos VALUES('a1000000-0000-4000-8000-000000000001','{school}',true),('a1000000-0000-4000-8000-000000000002','{school}',true);
 INSERT INTO public.escola_user_polos VALUES('{school}','{actor}','a1000000-0000-4000-8000-000000000001');
 INSERT INTO public.escola_turma_polos SELECT escola_id,id,ano_letivo,CASE WHEN id='{outside}' THEN 'a1000000-0000-4000-8000-000000000002'::uuid ELSE 'a1000000-0000-4000-8000-000000000001'::uuid END FROM public.turmas WHERE escola_id='{school}' AND session_id='{year}';
 """)
for bucket in ("pautas_zip","pautas_oficiais_fechadas"):
 status,_,_=supa("/storage/v1/bucket",{"id":bucket,"name":bucket,"public":False})
 assert 200<=status<300,("bucket setup",status)
for attempt in range(30):
 status,h,raw=supa("/rest/v1/rpc/klasse_pedagogical_backend_contract_v1",{"p_school":school},token,anon)
 if status==200:break
 time.sleep(1)
contract=json_result((status,h,raw),200)
assert contract["actor_id"]==actor and contract["privacy"] is True and contract["document_jobs_year"] is True
period=sql(f"SELECT id FROM public.periodos_letivos WHERE escola_id='{school}' AND ano_letivo_id='{year}' AND numero=1")
assert str(uuid.UUID(period))==period
route="/api/secretaria/documentos-oficiais/lote"
body={"escola_id":school,"ano_letivo_id":year,"tipo":"trimestral","periodo_letivo_id":period,"turma_ids":classes}
assert sql("SELECT count(*) FROM public.pautas_lote_jobs")=="0"
assert sql("SELECT count(*) FROM public.pautas_oficiais")=="0"
denied(request_app(route,"","POST",body))
denied(request_app(route,foreign_cookie,"POST",body))
denied(request_app(route,cookie,"POST",{**body,"turma_ids":[outside]}))
assert sql("SELECT count(*) FROM public.pautas_lote_jobs")=="0"
print("PASS real HTTP negative cases (anonymous, another school, another polo)",flush=True)

# Download conference/model with the same genuine user session before any
# official job. A PDF read must not create an official artifact or expose
# another classroom/student, and the direct route must check polo scope.
def preview_path(t,model=False):
 return "/api/secretaria/turmas/"+t+"/pauta-geral"+("/modelo" if model else "")+"?escola_id="+school+"&ano_letivo_id="+year+"&periodoLetivoId="+period+"&periodoNumero=1"
for t,expected,forbidden in [(classes[0],"Aluno QA Alfa","Aluno QA Beta"),(classes[1],"Aluno QA Beta","Aluno QA Alfa")]:
 status,headers,pdf=request_app(preview_path(t),cookie)
 assert status==200 and headers.get("Content-Type","").startswith("application/pdf") and pdf.startswith(b"%PDF-"),("conference HTTP",status,pdf.decode(errors="replace")[:400] if status!=200 else "")
 flat=" ".join(subprocess.check_output(["pdftotext","-layout","-","-"],input=pdf).decode().split())
 assert expected in flat and forbidden not in flat and "NPP" in flat and "NÃO OFICIAL" in flat and "Validar pauta" not in flat,("conference scope",t)
 row=next(line for line in subprocess.check_output(["pdftotext","-layout","-","-"],input=pdf).decode().splitlines() if expected in " ".join(line.split()))
 suffix=row.split(expected if expected in row else expected.split()[-1],1)[-1]
 marks=[int(x) for x in re.findall(r"(?<!\d)\d{1,2}(?!\d)",suffix)]
 assert marks[-7:]==[12,18,15,12,6,18,12],("conference grades",marks)
 status,headers,model_pdf=request_app(preview_path(t,True),cookie)
 assert status==200 and model_pdf.startswith(b"%PDF-"),("model HTTP",status,model_pdf.decode(errors="replace")[:400] if status!=200 else "")
 text=" ".join(subprocess.check_output(["pdftotext","-layout","-","-"],input=model_pdf).decode().split())
 assert expected not in text and forbidden not in text and "NÃO OFICIAL" in text and "MODELO" in text and "Validar pauta" not in text

# A missing real component must not stop conference or produce a partial MT.
removed=sql(f"""WITH removed AS (DELETE FROM public.notas n USING public.avaliacoes a,public.turma_disciplinas td
 WHERE n.avaliacao_id=a.id AND td.id=a.turma_disciplina_id AND td.turma_id='{classes[0]}'
 AND td.curso_matriz_id='70000000-0000-4000-8000-000000000002' AND a.tipo='NPT'
 RETURNING n.*) SELECT to_jsonb(removed)::text FROM removed""")
assert removed and len(removed.splitlines())==1
try:
 status,headers,partial=request_app(preview_path(classes[0]),cookie)
 assert status==200 and partial.startswith(b"%PDF-")
 row=next(line for line in subprocess.check_output(["pdftotext","-layout","-","-"],input=partial).decode().splitlines() if "Aluno QA Alfa" in " ".join(line.split()))
 suffix=row.split("Aluno QA Alfa" if "Aluno QA Alfa" in row else "Alfa",1)[-1]
 marks=[int(x) for x in re.findall(r"(?<!\d)\d{1,2}(?!\d)",suffix)]
 assert marks[-5:]==[12,18,15,12,6] and "-" in suffix,("partial conference must not invent MT",marks)

 # Exercise the actual DirectorPage and download buttons against the same
 # disposable DB and real signed DP session, while a component is missing.
 # The fixture's stored legacy name is a code, not the intended UI title.
 raw_label=sql(f"SELECT nome FROM public.turmas WHERE escola_id='{school}' AND id='{classes[0]}'")
 assert raw_label=="ESG-8ª Classe-M-Z", "fixture legacy name changed"
 label="8ª — Turma Z (Manhã)"
 scope=json_result(supa('/rest/v1/escolas?select=id,slug&id=eq.'+school,token=token,key=anon,method='GET'),200)
 assert len(scope)==1 and scope[0]['id']==school and scope[0]['slug'].startswith('pauta-qa-'), 'real actor must be able to resolve school slug'
 profile=json_result(supa('/rest/v1/profiles?select=current_escola_id,created_at&user_id=eq.'+actor+'&order=created_at.desc&limit=1',token=token,key=anon,method='GET'),200)
 memberships=json_result(supa('/rest/v1/escola_users?select=escola_id,papel,tenant_type,created_at,escola:escolas(tenant_type)&user_id=eq.'+actor+'&order=created_at.desc',token=token,key=anon,method='GET'),200)
 assert len(profile)==1 and profile[0]['current_escola_id']==school and len(memberships)==1 and memberships[0]['papel']=='diretor_pedagogico' and memberships[0]['escola_id']==school, 'canonical middleware own identity prerequisites'
 years=json_result(request_app("/api/secretaria/school-sessions?escolaId="+school,cookie),200)
 assert any(y["id"]==year for y in years["data"]), "real school-sessions reader"
 assert sql("select count(*) from klasse_identity.membership_state")=="0", "fixture must be a non-rollout school"
 legacy=json_result(supa("/rest/v1/rpc/user_has_role_in_school",{"p_escola_id":school,"p_roles":["admin","admin_escola","secretaria","diretor"]},token,anon),200)
 assert legacy is False, "DP must not inherit generic role"
 periods=json_result(request_app("/api/escola/"+school+"/admin/periodos-letivos?ano_letivo_id="+year,cookie),200)
 assert any(p["id"]==period for p in periods["periodos"]), "real period reader"
 class_list=json_result(request_app("/api/secretaria/documentos-oficiais/turmas?escola_id="+school+"&ano_letivo_id="+year+"&trimestre=1",cookie),200)
 assert classes[0] in {t["id"] for t in class_list["items"]} and outside not in {t["id"] for t in class_list["items"]}, "real scoped class list"
 assert next(t for t in class_list["items"] if t["id"]==classes[0])["pendencias"]==1, "pending NPT must be visible in real V2 class list"
 pending=json_result(request_app("/api/secretaria/documentos-oficiais/turmas/"+classes[0]+"/pendencias?ano_letivo_id="+year+"&trimestre=1",cookie),200)
 assert len(pending["items"])==1 and pending["items"][0]["tipo"]=="NPT" and pending["items"][0]["pendentes"]==1, "real pending subject scope"
 # The document fixture uses an older complete-profile body, before grades.write
 # was introduced. Only for this synthetic actor, simulate the released UI
 # capability. This is NOT a grade RPC or permission/RLS change in production;
 # the browser helper intercepts grade transport and tests its canonical shape,
 # while the independent period-writer workflow tests actual guarded SQL.
 sql(f"""DO $ui$ DECLARE body text; BEGIN
  SELECT pg_get_functiondef('klasse_private.institutional_membership_authority(uuid)'::regprocedure) INTO body;
  IF strpos(body,'END CASE;')=0 THEN RAISE EXCEPTION 'Unknown authority fixture'; END IF;
  EXECUTE replace(body,'END CASE;', 'END CASE; IF v_role=''diretor_pedagogico'' AND p_school=''{school}''::uuid AND v_uid=''{actor}''::uuid THEN v_caps:=v_caps||ARRAY[''grades.write'']; END IF;');
 END $ui$;""")
 ui_authority=json_result(supa("/rest/v1/rpc/klasse_institutional_membership_authority",{"p_school":school},token,anon),200)
 assert ui_authority["membership_role"]=="diretor_pedagogico" and "grades.write" in ui_authority["capabilities"]
 subprocess.run(["node",os.path.join(os.environ["GITHUB_WORKSPACE"],"supabase/ops/tests/pauta_queue_e2e_browser.mjs")],
  input=json.dumps({"app":app,"school":school,"slug":scope[0]["slug"],"year":year,"period":period,"turma":classes[0],"label":label,"cookie":cookie}),
  text=True,check=True)
 # Issue a real official pending snapshot, then verify that the missing
 # pupil is visible, no fabricated MT and no definitive publication.
 snapshot_body={**body,"turma_ids":[classes[0]],"quarterly_request_id":str(uuid.uuid4())}
 snapshot=json_result(request_app(route,cookie,"POST",snapshot_body),202)
 snapshot_id=str(uuid.UUID(snapshot["job_id"]))
 deadline=time.monotonic()+240
 while time.monotonic()<deadline:
  page=json_result(request_app(route+"?escola_id="+school,cookie),200)
  rec=next(x for x in page["items"] if x["id"]==snapshot_id)
  if rec["status"] in ("SUCCESS","FAILED"):break
  time.sleep(4)
 else:raise AssertionError("partial worker did not reach terminal state")
 assert rec["status"]=="SUCCESS" and rec["success_count"]==1,rec
 assert sql(f"SELECT status FROM public.pautas_oficiais WHERE escola_id='{school}' AND turma_id='{classes[0]}' AND periodo_letivo_id='{period}'")=="PENDING"
 assert sql(f"SELECT count(*) FROM public.balcao_academic_operacoes WHERE escola_id='{school}' AND resultado->>'partial'='true' AND resultado->>'status'='SUCCESS'")=="1"
 snap_dl=route+"/"+snapshot_id+"/download"
 status,headers,snap_zip=request_app(snap_dl,cookie)
 assert status==200 and hashlib.sha256(snap_zip).hexdigest()==headers["X-Artifact-Checksum"]
 with zipfile.ZipFile(io.BytesIO(snap_zip)) as bundle:
  manifest=json.loads(bundle.read("manifest.json"))
  assert len(manifest["files"])==1
  artifact=manifest["files"][0]
  partial_path=artifact["pdf_path"]
  assert artifact["filename"]==expected_pauta_filename(classes[0]),(artifact["filename"],expected_pauta_filename(classes[0]))
  pf=bundle.read(artifact["filename"])
  assert hashlib.sha256(pf).hexdigest()==artifact["checksum_sha256"]
  pdftext=subprocess.check_output(["pdftotext","-layout","-","-"],input=pf).decode()
  assert "PAUTA OFICIAL COM PENDÊNCIAS" in " ".join(pdftext.upper().split()) and "NÃO OFICIAL" not in pdftext
  row=next(line for line in pdftext.splitlines() if "Aluno QA Alfa" in " ".join(line.split()))
  marks=[int(x) for x in re.findall(r"(?<!\d)\d{1,2}(?!\d)",row.split("Aluno QA Alfa",1)[-1])]
  assert marks[-5:]==[12,18,15,12,6] and "PENDENTE" in row and "Aluno QA Beta" not in pdftext, row
  partial_qr=verify_qr(pf,artifact,True)
  result=consult(partial_qr,student_a_token)
  assert result["status"]=="available" and len(result["disciplinas"])==2
  grades=[{c["codigo"]:c["valor"] for c in d["componentes"]} for d in result["disciplinas"]]
  assert {"MAC":12,"NPT":18,"MT":15} in grades and {"MAC":12,"NPP":6,"NPT":None,"MT":None} in grades,grades
  assert consult(partial_qr,student_b_token)=={"status":"absent"}
  assert consult(partial_qr,token)=={"status":"denied"} and consult(partial_qr,foreign_token)=={"status":"denied"}
  status,_,private_partial=notes_page(partial_qr,student_a_cookie)
  assert status==200 and b'aria-label="Notas por disciplina"' in private_partial
  status,headers,reprint=request_app(snap_dl+"?turma_id="+classes[0],cookie)
  assert status==200 and reprint==pf, ("partial reprint",status)
  assert_pauta_filename(headers,classes[0])
  denied(request_app(snap_dl+"?turma_id="+classes[0],foreign_cookie))
  denied(request_app(snap_dl+"?turma_id="+outside,cookie))
 same=json_result(request_app(route,cookie,"POST",snapshot_body),202)
 assert same["job_id"]==snapshot_id and same["reused"] is True
 pending=json_result(request_app("/api/secretaria/documentos-oficiais/turmas/"+classes[0]+"/pendencias?ano_letivo_id="+year+"&trimestre=1",cookie),200)
 assert len(pending["items"])==1 and pending["items"][0]["pendentes"]==1,"partial publication must not erase live gaps"
 print("PASS real official pending PDF/ZIP/reprint; no definitive publication, live gap preserved, retry stable",flush=True)
finally:
 escaped=removed.replace("'","''")
 sql("INSERT INTO public.notas SELECT * FROM jsonb_populate_record(NULL::public.notas,'"+escaped+"'::jsonb)")
print("PASS conference with incomplete component, no partial MT; fixture restored",flush=True)
denied(request_app(preview_path(classes[0]),""))
denied(request_app(preview_path(classes[0]),foreign_cookie))
denied(request_app(preview_path(outside),cookie))
assert sql("SELECT count(*) FROM public.pautas_lote_jobs")=="1"
assert sql("SELECT count(*) FROM public.pautas_oficiais WHERE status='SUCCESS'")=="0"
print("PASS signed DP real HTTP conference/model PDF, no official writes, foreign tenant/polo denied",flush=True)

# Reproduce the production failure before the complete official run: the
# same DP JWT cannot read the raw roster, even when marked rows are valid.
# Mark the general subject only; the technical three-component offer remains
# unchanged, and the expected PDF scores below stay identical.
sql(f"""UPDATE public.turma_disciplinas SET avaliacao_modelo_snapshot=avaliacao_modelo_snapshot
 ||jsonb_build_object('regras',jsonb_build_object('raa_profile','transition'),
  'formula',jsonb_build_object('raa_106_26_periods',jsonb_build_object('1',avaliacao_modelo_snapshot->'componentes','2',avaliacao_modelo_snapshot->'componentes','3',avaliacao_modelo_snapshot->'componentes')))
 WHERE turma_id IN ('{classes[0]}','{classes[1]}') AND curso_matriz_id='70000000-0000-4000-8000-000000000001'""")
marked_offer=sql(f"SELECT id FROM public.turma_disciplinas WHERE turma_id='{classes[0]}' AND avaliacao_modelo_snapshot->'formula' ? 'raa_106_26_periods'")
marked_enrollment=sql(f"SELECT id FROM public.matriculas WHERE turma_id='{classes[0]}' AND ativo")
assert str(uuid.UUID(marked_offer))==marked_offer and str(uuid.UUID(marked_enrollment))==marked_enrollment
raw_scope=supa("/rest/v1/matriculas?select=id&id=eq."+marked_enrollment,token=token,key=anon,method="GET")
assert raw_scope[0]==403 or (raw_scope[0]==200 and json.loads(raw_scope[2])==[]), "raw RLS must remain closed"
old=supa("/rest/v1/rpc/raa_document_period_rows_v1",{"p_escola_id":school,"p_turma_id":classes[0],"p_offerings":[marked_offer],"p_matriculas":[marked_enrollment]},token,anon)
assert old[0]==403 and json.loads(old[2])["code"]=="42501",("unscoped marked DP read must remain denied",old[0])
scope_args={"p_job":snapshot_id,"p_school":school,"p_turma":classes[0],"p_period":period,"p_actor":actor,"p_token":str(uuid.uuid4()),"p_offerings":[marked_offer],"p_matriculas":[marked_enrollment]}
for candidate_token,candidate_key,overrides in [(token,anon,{}),(foreign_token,anon,{}),(anon,anon,{}),(service,service,{})]:
 denied(supa("/rest/v1/rpc/pauta_lote_raa_rows_v1",{**scope_args,**overrides},candidate_token,candidate_key))
print("PASS marked RAA reproduces direct invoker denial; raw roster closed; completed-job, foreign, anonymous and service scopes denied",flush=True)

body={**body,"quarterly_request_id":str(uuid.uuid4())}
started=json_result(request_app(route,cookie,"POST",body),202)
job=str(uuid.UUID(started["job_id"]))
assert started["ok"] is True
print("PASS real HTTP reserved and dispatched batch",flush=True)
# The worker must claim, render, upload and commit; this script never
# updates the state or writes an artifact. Poll only the authorized route.
deadline=time.monotonic()+240
while time.monotonic()<deadline:
 page=json_result(request_app(route+"?escola_id="+school,cookie),200)
 record=next((x for x in page["items"] if x["id"]==job),None)
 assert record is not None
 if record["status"] in ("SUCCESS","FAILED"):break
 time.sleep(4)
else:raise AssertionError("real worker did not reach a terminal state")
assert record["status"]=="SUCCESS" and record["processed"]==2 and record["success_count"]==2 and record["failed_count"]==0,record
assert {x["turma_id"] for x in record["itens"] if x["status"]=="SUCCESS"}==set(classes),record
assert sql(f"SELECT count(*) FROM public.pautas_lote_itens WHERE job_id='{job}' AND worker_claim_id IS NOT NULL AND status='SUCCESS'")=="2"
assert sql(f"SELECT count(*) FROM public.pautas_oficiais WHERE escola_id='{school}' AND periodo_letivo_id='{period}' AND status='SUCCESS'")=="2"
print("PASS real Inngest worker claimed and committed two official PDFs with marked general and unchanged technical subjects",flush=True)
download=route+"/"+job+"/download"
status,headers,content=request_app(download,cookie)
assert status==200 and headers.get("Content-Type","").startswith("application/zip")
assert hashlib.sha256(content).hexdigest()==headers["X-Artifact-Checksum"]
final_qr={}
with zipfile.ZipFile(io.BytesIO(content)) as bundle:
 assert bundle.testzip() is None
 manifest=json.loads(bundle.read("manifest.json"))
 assert manifest["job_id"]==job and manifest["escola_id"]==school
 assert (manifest["total"],manifest["success_count"],manifest["failed_count"])==(2,2,0)
 assert {f["turma_id"] for f in manifest["files"]}==set(classes)
 assert len(bundle.namelist())==3
 for f in manifest["files"]:
  name=f["filename"]
  assert name==expected_pauta_filename(f["turma_id"]),(name,expected_pauta_filename(f["turma_id"]))
  pdf=bundle.read(name)
  assert pdf.startswith(b"%PDF-") and len(pdf)>800
  assert hashlib.sha256(pdf).hexdigest()==f["checksum_sha256"]
  # Validate the actual rendered bytes and that each classroom's own student
  # appears, the other student's name does not, and the technical column exists.
  text=subprocess.check_output(["pdftotext","-layout","-","-"],input=pdf).decode()
  expected="Aluno QA Alfa" if f["turma_id"]==classes[0] else "Aluno QA Beta"
  forbidden="Aluno QA Beta" if f["turma_id"]==classes[0] else "Aluno QA Alfa"
  flat=" ".join(text.split())
  assert expected in flat and forbidden not in flat and "NPP" in flat,("unexpected PDF roster or component",f["turma_id"])
  # Fisica sorts before Matematica; MAC=12, NPT=18, MT=15 for the
  # first offer. The second has NPP=6, yielding MT=12, not 15.
  row=next(line for line in text.splitlines() if expected in " ".join(line.split()))
  suffix=row.split(expected if expected in row else expected.split()[-1],1)[-1]
  marks=[int(x) for x in re.findall(r"(?<!\d)\d{1,2}(?!\d)",suffix)]
  # Age/chamada may precede marks; the final seven numeric marks are
  # two-component plus three-component offers, both with actual MT.
  assert marks[-7:]==[12,18,15,12,6,18,12],("quarterly marks/MT incorrect",f["turma_id"],marks)
  final_qr[f["turma_id"]]=verify_qr(pdf,f,False)
# Genuine independent student sessions: no service-role reads of grade receipt.
# This reduced queue fixture has no payment entitlement/ledger; actual debt
# validation remains in the dedicated contract/hosted QA, not inferred here.
for cls,own_jwt,own_cookie,other_jwt,other_cookie in (
 (classes[0],student_a_token,student_a_cookie,student_b_token,student_b_cookie),
 (classes[1],student_b_token,student_b_cookie,student_a_token,student_a_cookie),
):
 qr=final_qr[cls]
 result=consult(qr,own_jwt)
 assert result["status"]=="available" and len(result["disciplinas"])==2
 grades=[{c["codigo"]:c["valor"] for c in d["componentes"]} for d in result["disciplinas"]]
 assert {"MAC":12,"NPT":18,"MT":15} in grades and {"MAC":12,"NPP":6,"NPT":18,"MT":12} in grades
 assert consult(qr,other_jwt)=={"status":"absent"}
 assert consult(qr,token)=={"status":"denied"} and consult(qr,foreign_token)=={"status":"denied"}
 kind,public_id,proof=qr
 denied(supa("/rest/v1/rpc/pauta_aluno_consulta_v1",{"p_kind":kind,"p_public_id":public_id,"p_proof":proof},anon,anon))
 status,headers,html=notes_page(qr,own_cookie)
 assert status==200 and b'aria-label="Notas por disciplina"' in html,"real own pupil page"
 status,headers,html=notes_page(qr,other_cookie)
 assert status==200 and b'aria-label="Notas por disciplina"' not in html and "Não constas nesta pauta.".encode() in html,"other pupil not in emitted roster"
print("PASS real QR metadata, sealed receipts, own pupil page and cross-pupil/tenant/staff/anonymous denial",flush=True)
sql(f"DELETE FROM auth.sessions WHERE user_id='{student_a}'")
revoked=supa("/rest/v1/rpc/pauta_aluno_consulta_v1",{"p_kind":final_qr[classes[0]][0],"p_public_id":final_qr[classes[0]][1],"p_proof":final_qr[classes[0]][2]},student_a_token,anon)
assert revoked[0] in (401,403) or json_result(revoked,200)=={"status":"denied"}
status,_,html=notes_page(final_qr[classes[0]],student_a_cookie)
assert b'aria-label="Notas por disciplina"' not in html
print("PASS genuine revoked pupil session cannot read snapshot",flush=True)
print("PASS real KLASSE download: two class-isolated PDFs, NPP, manifest and hashes",flush=True)
again=json_result(request_app(route,cookie,"POST",body),202)
assert again["job_id"]==job and again["reused"] is True
assert sql(f"SELECT count(*) FROM public.pautas_lote_jobs WHERE escola_id='{school}'")=="2"
assert sql(f"SELECT pdf_path FROM public.pautas_oficiais WHERE escola_id='{school}' AND turma_id='{classes[0]}' AND periodo_letivo_id='{period}'")!=partial_path
assert request_app(snap_dl+"?turma_id="+classes[0],cookie)[2]==pf,"prior partial artifact must stay immutable after final publication"
assert consult(partial_qr,student_b_token)=={"status":"unavailable"},"definitive edition supersedes the partial QR"
denied(request_app(download,foreign_cookie))
# Install only the emergency increment in this disposable database. The
# legacy real Inngest path above must still pass without this increment.
candidate=Path(__file__).resolve().parents[1]/"candidates"/"pautas_lote_http_recovery_v1.sql"
subprocess.check_call(["psql",db,"-X","-v","ON_ERROR_STOP=1","-f",str(candidate)])
sql("NOTIFY pgrst,'reload schema'")
deadline=time.monotonic()+30
while time.monotonic()<deadline:
 status,_,_=supa("/rest/v1/rpc/pautas_lote_http_mode_v1",{"p_job":job,"p_school":school})
 if status==200:break
 time.sleep(1)
else:raise AssertionError("direct contract not visible")
# Ensure both subjects are active in period 2, so this exercises a newly
# generated marked artifact and not the immutable period-1 existing bytes.
sql(f"UPDATE public.turma_disciplinas SET periodos_ativos=ARRAY[1,2,3] WHERE turma_id IN ('{classes[0]}','{classes[1]}')")
direct_period=sql(f"SELECT id FROM public.periodos_letivos WHERE escola_id='{school}' AND ano_letivo_id='{year}' AND numero=2 AND offering_id IS NULL")
assert str(uuid.UUID(direct_period))==direct_period and direct_period!=period
direct_body={**body,"periodo_letivo_id":direct_period,"quarterly_request_id":str(uuid.uuid4())}
direct_start=json_result(request_app(route,cookie,"POST",direct_body),202)
assert direct_start["direct_process"] is True,direct_start
direct_job=str(uuid.UUID(direct_start["job_id"]))
assert direct_job!=job
direct_endpoint=route+"/processar"
direct_input={"job_id":direct_job,"escola_id":school}
denied(request_app(direct_endpoint,"","POST",direct_input))
denied(request_app(direct_endpoint,foreign_cookie,"POST",direct_input))
assert sql(f"SELECT count(*) FROM public.pautas_lote_itens WHERE job_id='{direct_job}' AND status='QUEUED' AND worker_claim_id IS NULL")=="2"
first=json_result(request_app(direct_endpoint,cookie,"POST",direct_input),200)
assert first["processed"]==1 and not first["terminal"],first
assert sql(f"SELECT count(*) FROM public.pautas_lote_itens WHERE job_id='{direct_job}' AND status='SUCCESS' AND worker_claim_id LIKE 'http-doc:%'")=="1"
second=json_result(request_app(direct_endpoint,cookie,"POST",direct_input),200)
assert second["terminal"] and second["status"]=="SUCCESS" and second["processed"]==2,second
direct_download=route+"/"+direct_job+"/download"
status,headers,content=request_app(direct_download,cookie)
assert status==200 and hashlib.sha256(content).hexdigest()==headers["X-Artifact-Checksum"]
with zipfile.ZipFile(io.BytesIO(content)) as bundle:
 assert bundle.testzip() is None
 manifest=json.loads(bundle.read("manifest.json"))
 assert manifest["job_id"]==direct_job and manifest["success_count"]==2 and manifest["failed_count"]==0
 assert {f["turma_id"] for f in manifest["files"]}==set(classes)
 for f in manifest["files"]:
  assert f["filename"]==expected_pauta_filename(f["turma_id"]),(f["filename"],expected_pauta_filename(f["turma_id"]))
  pdf=bundle.read(f["filename"])
  assert pdf.startswith(b"%PDF-") and hashlib.sha256(pdf).hexdigest()==f["checksum_sha256"]
  expected="Aluno QA Alfa" if f["turma_id"]==classes[0] else "Aluno QA Beta"
  forbidden="Aluno QA Beta" if f["turma_id"]==classes[0] else "Aluno QA Alfa"
  text=subprocess.check_output(["pdftotext","-layout","-","-"],input=pdf).decode()
  assert expected in " ".join(text.split()) and forbidden not in " ".join(text.split())
  assert "PAUTA OFICIAL COM PENDÊNCIAS" in " ".join(text.upper().split()), "period 2 missing notes must remain explicit"
  direct_partial_qr=verify_qr(pdf,f,True)
  result=consult(direct_partial_qr,student_b_token)
  if f["turma_id"]==classes[1]:
   assert result["status"]=="available" and len(result["disciplinas"])==2
   assert all(c["valor"] is None for d in result["disciplinas"] for c in d["componentes"]),result
  else:
   assert result=={"status":"absent"}
# A fresh period cannot silently reuse prior immutable PDFs.
assert sql(f"SELECT count(*) FROM public.pautas_oficiais WHERE escola_id='{school}' AND periodo_letivo_id='{direct_period}' AND status='PENDING'")=="2"
assert json_result(request_app(direct_endpoint,cookie,"POST",direct_input),200)["terminal"]
assert request_app(direct_download,cookie)[2]==content
denied(request_app(direct_download,foreign_cookie))
print("PASS authenticated HTTP-only two-class official generation, persisted resume, PDF/ZIP checksums and tenant denial",flush=True)
# Cancellation parity: the already authenticated DP route must request once,
# finalize via the canonical service fence, and tolerate safe repeat calls.
acl=sql("""SELECT has_table_privilege('service_role','public.audit_logs','INSERT'),
 has_sequence_privilege('service_role','public.audit_logs_id_seq','USAGE'),
 has_table_privilege('service_role','public.pautas_lote_jobs','UPDATE'),
 has_table_privilege('service_role','public.pautas_lote_itens','UPDATE'),
 has_table_privilege('anon','public.audit_logs','INSERT'),
 has_table_privilege('authenticated','public.audit_logs','INSERT')""")
assert acl=="t|t|t|t|f|f",("service audit ACL must match production; human raw INSERT remains denied",acl)
print("PASS disposable service audit ACL parity, anonymous and authenticated audit writes remain denied",flush=True)
cancel_candidate=Path(__file__).resolve().parents[1]/"candidates"/"pedagogical_document_cancel_idempotent_v1.sql"
subprocess.check_call(["psql",db,"-X","-v","ON_ERROR_STOP=1","-f",str(cancel_candidate)])
metadata_candidate=cancel_candidate.with_name("pedagogical_document_cancel_metadata_v1.sql")
subprocess.check_call(["psql",db,"-X","-v","ON_ERROR_STOP=1","-f",str(metadata_candidate)])
sql("NOTIFY pgrst,'reload schema'")
cancel_endpoint=route+"/cancel"
def new_cancel_test_job():
 response=json_result(request_app(route,cookie,"POST",{**body,"quarterly_request_id":str(uuid.uuid4())}),202)
 assert response["direct_process"] is True
 return str(uuid.UUID(response["job_id"]))
def cancel_request(j,identity=cookie):
 return request_app(cancel_endpoint,identity,"POST",{"job_id":j})
def saved_cancel(j):
 return sql(f"SELECT jsonb_build_object('status',status,'requested',cancel_requested_at,'processed',processed,'success',success_count,'failed',failed_count)::text FROM public.pautas_lote_jobs WHERE id='{j}'")
def visible_job(j,expected):
 # Real authenticated list and detail API must retain the authoritative
 # cancellation field even though the storage status remains FAILED.
 listed=json_result(request_app(route+"?escola_id="+school,cookie),200)
 rec=next(x for x in listed["items"] if x["id"]==j)
 detail=json_result(supa("/rest/v1/rpc/klasse_pedagogical_job_metadata_v1",{"p_school":school,"p_job":j,"p_offset":0},token,anon),200)["job"]
 assert rec["status"]==detail["status"]==expected
 assert "cancel_requested_at" in rec and rec["cancel_requested_at"]==detail["cancel_requested_at"]
 return rec
def browser_cancel(j,state):
 subprocess.run(["node",os.path.join(os.environ["GITHUB_WORKSPACE"],"supabase/ops/tests/pauta_queue_e2e_cancelled_ui.mjs")],
  input=json.dumps({"app":app,"school":school,"slug":scope[0]["slug"],"year":year,"job":j,"state":state,"cookie":cookie}),
  text=True,check=True)
denied(cancel_request(job)) # no cancellation of a genuinely successful export
cancel_job=new_cancel_test_job()
assert visible_job(cancel_job,"PROCESSING")["cancel_requested_at"] is None
denied(cancel_request(cancel_job,""))
denied(cancel_request(cancel_job,foreign_cookie))
assert json_result(cancel_request(cancel_job),200)["status"]=="CANCELLED"
saved=saved_cancel(cancel_job)
assert json.loads(saved)["status"]=="FAILED" and json.loads(saved)["requested"]
first_cancel=visible_job(cancel_job,"FAILED")
assert first_cancel["cancel_requested_at"]==json.loads(saved)["requested"] and first_cancel["download_url"] is None
denied(supa("/rest/v1/rpc/klasse_pedagogical_job_metadata_v1",{"p_school":school,"p_job":cancel_job,"p_offset":0},foreign_token,anon))
assert json_result(cancel_request(cancel_job),200)["status"]=="CANCELLED" and saved_cancel(cancel_job)==saved
assert visible_job(cancel_job,"FAILED")["cancel_requested_at"]==first_cancel["cancel_requested_at"]
assert json_result(request_app(direct_endpoint,cookie,"POST",{"job_id":cancel_job,"escola_id":school}),200)=={"ok":True,"terminal":True,"status":"CANCELLED"}
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE entity_id='{cancel_job}' AND action='DOCUMENT_BATCH_CANCEL_REQUESTED'")=="1"
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE entity_id='{cancel_job}' AND action='DOCUMENT_BATCH_CANCELLED'")=="1"
retry=json_result(request_app(route+"/reprocess",cookie,"POST",{"job_id":cancel_job}),409)
assert "Lote cancelado" in retry["error"]
# The underlying RPC must also refuse to reopen a cancelled job.
denied(supa("/rest/v1/rpc/klasse_pedagogical_document_job_action_v1",{"p_school":school,"p_job":cancel_job,"p_action":"reprocess"},token,anon))
assert saved_cancel(cancel_job)==saved
assert sql(f"SELECT count(*) FROM public.pautas_lote_itens WHERE job_id='{cancel_job}' AND status='FAILED'")==str(json.loads(saved)["failed"])
browser_cancel(cancel_job,"CANCELLED")
print("PASS queued DP cancellation finalizes once, returns CANCELLED on retry and process replay, preserves counters",flush=True)

# Exercise the real claim/finish RPCs on a separate synthetic job. The cancel
# request must neither reclaim the active item nor permit subsequent claims.
active_job=new_cancel_test_job()
lease=str(uuid.uuid4()); run="http-doc:"+lease
assert json_result(supa("/rest/v1/rpc/pautas_lote_http_claim_v1",{"p_job":active_job,"p_school":school,"p_actor":actor,"p_lease":lease}),200)["status"]=="CLAIMED"
claim_args={"p_job_id":active_job,"p_escola_id":school,"p_turma_id":classes[0],"p_tipo":"trimestral","p_run":run}
assert json_result(supa("/rest/v1/rpc/pautas_lote_claim_item_v1",claim_args),200)["status"]=="CLAIMED"
assert json_result(cancel_request(active_job),202)["status"]=="CANCEL_REQUESTED"
pending=saved_cancel(active_job)
assert json.loads(pending)["status"]=="PROCESSING" and json.loads(pending)["requested"]
assert visible_job(active_job,"PROCESSING")["cancel_requested_at"]==json.loads(pending)["requested"]
assert "Lote cancelado" in json_result(request_app(route+"/reprocess",cookie,"POST",{"job_id":active_job}),409)["error"]
browser_cancel(active_job,"CANCEL_REQUESTED")
assert json_result(cancel_request(active_job),202)["status"]=="CANCEL_REQUESTED" and saved_cancel(active_job)==pending
assert sql(f"SELECT status||':'||worker_claim_id FROM public.pautas_lote_itens WHERE job_id='{active_job}' AND turma_id='{classes[0]}'")=="PROCESSING:"+run
assert json_result(supa("/rest/v1/rpc/pautas_lote_claim_item_v1",{**claim_args,"p_turma_id":classes[1]}),200)["status"]=="SKIPPED"
assert json_result(supa("/rest/v1/rpc/pautas_lote_finish_item_v1",{"p_job_id":active_job,"p_escola_id":school,"p_turma_id":classes[0],"p_run":run,"p_success":False,"p_pdf_path":None,"p_checksum":None,"p_expires_at":None,"p_error":"fixture"}),200) is True
assert json_result(request_app(direct_endpoint,cookie,"POST",{"job_id":active_job,"escola_id":school}),200)=={"ok":True,"terminal":True,"status":"CANCELLED"}
assert json_result(cancel_request(active_job),200)["status"]=="CANCELLED"
closed=json.loads(saved_cancel(active_job))
assert closed["requested"]==json.loads(pending)["requested"] and closed["processed"]==2 and closed["failed"]==2
assert visible_job(active_job,"FAILED")["cancel_requested_at"]==closed["requested"]
assert "Lote cancelado" in json_result(request_app(route+"/reprocess",cookie,"POST",{"job_id":active_job}),409)["error"]
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE entity_id='{active_job}' AND action='DOCUMENT_BATCH_CANCEL_REQUESTED'")=="1"
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE entity_id='{active_job}' AND action='DOCUMENT_BATCH_CANCELLED'")=="1"
assert json_result(supa("/rest/v1/rpc/pautas_lote_http_release_v1",{"p_job":active_job,"p_school":school,"p_lease":lease}),200) is True
print("PASS active claim never reclaimed; repeat cancel is stable, new claims skipped, canonical worker finish permits cancellation",flush=True)
sql(f"DELETE FROM auth.sessions WHERE user_id='{actor}'")
denied(request_app(download,cookie))
denied(request_app(preview_path(classes[0]),cookie))
print("PASS idempotence, independent foreign JWT and revoked original session denied",flush=True)
print("LIMIT: disposable reduced schema; source-version and MED-readiness fixture doubles remain; not a deployed Cloudflare/Inngest test.")
