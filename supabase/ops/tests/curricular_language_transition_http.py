"""Disposable GoTrue/PostgREST: two genuine sessions race the same transition.
No production URL, no forged JWT, no direct role/session GUC simulation.
Fixture doubles for the effective institutional authority remain explicit.
"""
import base64
import concurrent.futures
from contextlib import contextmanager
import json
import secrets
import select
import subprocess
import threading
import time
import uuid
from urllib import request, error
from urllib.parse import urlparse

status = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base, db = status["API_URL"], status["DB_URL"]
for url in (base, db):
    assert urlparse(url).hostname in ("127.0.0.1", "localhost", "::1"), "disposable instance required"
anon, service = status["ANON_KEY"], status["SERVICE_ROLE_KEY"]
def sql(query):
    return subprocess.check_output(["psql", db, "-XAt", "-v", "ON_ERROR_STOP=1", "-c", query], text=True).strip()
def ident(n):
    return str(uuid.UUID("00000000-0000-4000-8000-" + str(n).zfill(12)))
def http(path, token, body=None, method="POST", key=anon):
    req = request.Request(base+path, data=None if body is None else json.dumps(body).encode(), method=method,
                          headers={"apikey":key, "Authorization":"Bearer "+token,
                                   "Content-Type":"application/json", "Prefer":"return=representation"})
    try:
        with request.urlopen(req, timeout=30) as res:
            raw=res.read()
            return res.status, json.loads(raw) if raw else None
    except error.HTTPError as exc:
        return exc.code, json.loads(exc.read())
def actor(role, school):
    email=f"language-{uuid.uuid4().hex}@example.invalid"
    password=secrets.token_urlsafe(32)+"Aa!1"
    code,res=http("/auth/v1/admin/users",service,{"email":email,"password":password,"email_confirm":True,
                   "app_metadata":{"escola_id":school}},key=service)
    assert code in (200,201),code
    uid=str(uuid.UUID((res.get("user") or res)["id"]))
    sql(f"INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('{school}','{uid}','{role}'); "
        f"INSERT INTO public.profiles(user_id,role) VALUES('{uid}','{role}')")
    code,res=http("/auth/v1/token?grant_type=password",anon,{"email":email,"password":password})
    assert code==200,code
    token=res["access_token"]
    payload=token.split(".")[1]
    claims=json.loads(base64.urlsafe_b64decode(payload+"="*((-len(payload))%4)))
    sid=str(uuid.UUID(claims["session_id"]))
    assert sql(f"SELECT count(*) FROM auth.sessions WHERE id='{sid}' AND user_id='{uid}'")=="1"
    return uid,token,sid

school, other, year = ident(1),ident(2),ident(31)
course, cls, published, matrix = [ident(x) for x in (1901,1902,1903,1904)]
t1,t2,o1,o2,a1,a2=[ident(x) for x in (1905,1906,1907,1908,1909,1910)]
slot1,slot2,m1,m2=[ident(x) for x in (1911,1912,1913,1914)]
generic=ident(320)
uid1,token1,sid1=actor("admin_escola",school)
uid2,token2,sid2=actor("admin_escola",school)
_,teacher,_=actor("professor",school)
_,foreign,_=actor("admin_escola",other)
assert uid1!=uid2 and sid1!=sid2
sql(f"""
INSERT INTO public.cursos(id,escola_id,nome,codigo) VALUES('{course}','{school}','Línguas HTTP concorrentes','LHC');
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id,numero) VALUES('{cls}','{school}','{course}','10ª Classe','{year}',10);
INSERT INTO public.curso_curriculos(id,escola_id,curso_id,classe_id,ano_letivo_id,version,status) VALUES('{published}','{school}','{course}','{cls}','{year}',1,'published');
INSERT INTO public.curso_matriz(id,escola_id,curso_id,classe_id,disciplina_id,curso_curriculo_id,carga_horaria,carga_horaria_semanal,
 obrigatoria,ordem,ativo,classificacao,periodos_ativos,entra_no_horario,avaliacao_mode,status_completude,status_horario,status_avaliacao,conta_para_media_med)
VALUES('{matrix}','{school}','{course}','{cls}','{generic}','{published}',3,3,true,1,true,'core',ARRAY[1,2,3],true,'inherit_school','completo','completo','completo',true);
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo,session_id,turno,opcoes_curriculares_turma)
VALUES('{t1}','{school}','{course}','{cls}','{year}',2026,'{year}','M','{{}}'),
('{t2}','{school}','{course}','{cls}','{year}',2026,'{year}','M','{{}}');
INSERT INTO public.matriculas VALUES('{m1}','{school}','{t1}'),('{m2}','{school}','{t2}');
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,professor_id,carga_horaria_semanal,classificacao,
 entra_no_horario,periodos_ativos,avaliacao_mode,avaliacao_disciplina_id,conta_para_media_med)
VALUES('{o1}','{school}','{t1}','{matrix}',NULL,3,'core',true,ARRAY[1,2,3],'inherit_school','{generic}',true),
('{o2}','{school}','{t2}','{matrix}',NULL,3,'core',true,ARRAY[1,2,3],'inherit_school','{generic}',true);
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,ano_letivo,trimestre,nome,tipo,peso,nota_max)
VALUES('{a1}','{school}','{o1}','{ident(710)}',2026,1,'MAC','MAC',1,20),('{a2}','{school}','{o2}','{ident(710)}',2026,1,'MAC','MAC',1,20);
INSERT INTO public.horario_slots VALUES('{slot1}','{school}','matinal',1,'08:00','08:45',false),
('{slot2}','{school}','matinal',1,'09:00','09:45',false);
""")
# Disposable test fixture only. Seed the exact approved model before running
# the existing transaction and authenticated concurrency checks.
sql(f"""
ALTER TABLE public.turma_disciplinas DISABLE TRIGGER raa_offering_snapshot_guard_v1;
WITH policy AS (SELECT '{{"1":[{{"code":"MAC","peso":50}},{{"code":"NPT","peso":50}}],"2":[{{"code":"MAC","peso":50}},{{"code":"NPT","peso":50}}],"3":[{{"code":"MAC","peso":50}},{{"code":"NPT","peso":50}}]}}'::jsonb AS periods)
UPDATE public.turma_disciplinas SET modelo_avaliacao_id=NULL,avaliacao_modelo_snapshot=jsonb_build_object(
 'version',1,'tipo','trimestral','estado','resolvido','origem','raa_106_26_reconciliacao','modelo_id',NULL,
 'componentes',periods->'1','regras',jsonb_build_object('raa_profile','transition','raa_policy_source','owner-quarterly-50-50-2026-12-15',
 'raa_policy_sha256',encode(sha256(convert_to(periods::text,'UTF8')),'hex')),'formula',jsonb_build_object('raa_106_26_periods',periods))
FROM policy WHERE id IN ('{o1}','{o2}');
ALTER TABLE public.turma_disciplinas ENABLE TRIGGER raa_offering_snapshot_guard_v1;
""")
snapshot_fingerprint = sql(f"SELECT md5(string_agg(avaliacao_modelo_snapshot::text,',' ORDER BY id)) FROM public.turma_disciplinas WHERE id IN ('{o1}','{o2}')")
rpcname="curriculo_language_transition_v1"
body={"p_school":school,"p_course":course,"p_class":cls,"p_year":year,"p_expected":published,
      "p_choices":{t1:"en",t2:"fr"},"p_provisional":False}
def rpc(name,token,payload): return http("/rest/v1/rpc/"+name,token,payload)
def denied(result): assert 400<=result[0]<500,result
# Only test environment receives the otherwise disabled grant.
sql("SET ROLE klasse_curriculum_writer; GRANT EXECUTE ON FUNCTION public.curriculo_language_transition_v1(uuid,uuid,uuid,uuid,uuid,jsonb,boolean) TO authenticated; RESET ROLE; NOTIFY pgrst,'reload schema'")
for i in range(20):
    result=rpc(rpcname,teacher,body)
    if result[0]!=404: break
    time.sleep(0.5)
denied(result)
assert result[1].get("code")=="42501",result
denied(rpc(rpcname,foreign,body))
# Canonical timetable writers are exercised with a genuine signed session.
for turma,slot in ((t1,slot1),(t2,slot2)):
    code,version=rpc("ensure_horario_versao",token1,{"p_escola_id":school,"p_turma_id":turma,"p_versao_id":None,"p_status":"draft"})
    assert code==200,(code,version)
    code,res=rpc("upsert_quadro_horarios_versao_atomic",token1,{"p_escola_id":school,"p_turma_id":turma,"p_versao_id":version,
       "p_items":[{"slot_id":slot,"disciplina_id":generic,"sala_id":None,"professor_id":None}],"p_publish":True})
    assert code==200 and res["published_id"]==version,(code,res)

def before():
    return sql(f"""SELECT md5(jsonb_build_object(
      'curriculum',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.curso_curriculos c WHERE c.classe_id='{cls}'),
      'offers',(SELECT jsonb_agg(to_jsonb(td) ORDER BY td.id) FROM public.turma_disciplinas td WHERE td.turma_id IN('{t1}','{t2}')),
      'assessments',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.avaliacoes a WHERE a.turma_disciplina_id IN('{o1}','{o2}')),
      'versions',(SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id) FROM public.horario_versoes h WHERE h.turma_id IN('{t1}','{t2}')),
      'matrix',(SELECT jsonb_agg(to_jsonb(cm) ORDER BY cm.id) FROM public.curso_matriz cm WHERE cm.escola_id='{school}' AND cm.classe_id='{cls}'),
      'turmas',(SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.turmas t WHERE t.id IN('{t1}','{t2}')),
      'slots',(SELECT jsonb_agg(to_jsonb(q) ORDER BY q.id) FROM public.quadro_horarios q WHERE q.turma_id IN('{t1}','{t2}')),
      'audit',(SELECT count(*) FROM public.audit_logs WHERE escola_id='{school}' AND action='LANGUAGE_CURRICULUM_TRANSITION'))::text)""")
fingerprint=before()
# Exercise each canonical lock while it is actually held by a separate DB
# transaction. PT409 must arrive BEFORE the lock is released, with no writes.
@contextmanager
def held_lock(statement):
    holder=subprocess.Popen(["psql",db,"-XAtq","-v","ON_ERROR_STOP=1"],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        holder.stdin.write("BEGIN; "+statement+";\n")
        holder.stdin.flush()
        deadline=time.monotonic()+10
        while True:
            assert time.monotonic()<deadline,"lock holder timed out"
            ready,_,_=select.select([holder.stdout],[],[],0.5)
            if ready and holder.stdout.readline().strip()=="LOCKED": break
        yield
    finally:
        holder.communicate("ROLLBACK;\n",timeout=10)
        assert holder.returncode==0,"lock holder failed"

def assert_conflict(result, expected_messages):
    code,res=result
    assert code==409 and res.get("code")=="PT409" and res.get("message") in expected_messages,(code,res)

for lock_key in (f"{school}:{course}:{year}",f"klasse:teacher-assign:{school}",f"horarios:{school}"):
    with held_lock(f"SELECT 'LOCKED' FROM (SELECT pg_advisory_xact_lock(hashtextextended('{lock_key}',0))) AS locked"):
        started=time.monotonic()
        assert_conflict(rpc(rpcname,token1,body),{"ACADEMIC_CONTEXT_RETRY","HORARIO_RETRY: recarregue e tente novamente","HORARIO_RETRY"})
        assert time.monotonic()-started<5,"HTTP conflict response delayed"
        assert before()==fingerprint
# NOWAIT conflicts must also be mapped without changing the SQL row lock.
with held_lock(f"SELECT 'LOCKED' FROM public.matriculas WHERE id='{m1}' FOR UPDATE"):
    started=time.monotonic()
    assert_conflict(rpc(rpcname,token1,body),{"ACADEMIC_CONTEXT_RETRY"})
    assert time.monotonic()-started<5,"HTTP row-lock conflict delayed"
    assert before()==fingerprint

# Both real access tokens submit the same expected version at the same instant.
barrier=threading.Barrier(2)
def race(token):
    barrier.wait(timeout=10)
    return rpc(rpcname,token,body)
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
    fs=[pool.submit(race,t) for t in (token1,token2)]
    outcomes=[f.result(timeout=35) for f in fs]
wins=[r for code,r in outcomes if code==200]
losses=[(code,r) for code,r in outcomes if code==409]
assert len(wins)==len(losses)==1 and wins[0].get("ok") is True,outcomes
assert_conflict(losses[0],{"ACADEMIC_CONTEXT_RETRY","LANGUAGE_TRANSITION_SOURCE_CHANGED","CURRICULO_CHANGED"})
new=str(uuid.UUID(wins[0]["curriculum_id"]))
assert sql(f"SELECT count(*) FROM public.curso_curriculos WHERE classe_id='{cls}' AND status='published'")=="1"
assert sql(f"SELECT count(*) FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id WHERE td.id IN('{o1}','{o2}') AND cm.curso_curriculo_id='{new}'")=="2"
assert sql(f"SELECT count(*) FROM public.turma_disciplinas WHERE turma_id IN('{t1}','{t2}')")=="2"
assert sql(f"SELECT count(*) FROM public.avaliacoes WHERE id IN('{a1}','{a2}') AND turma_disciplina_id IN('{o1}','{o2}')")=="2"
assert sql(f"SELECT count(*) FROM public.horario_versoes WHERE turma_id IN('{t1}','{t2}') AND status='publicada'")=="2"
assert sql(f"SELECT count(*) FROM public.horario_versoes WHERE turma_id IN('{t1}','{t2}') AND status='arquivada'")=="2"
assert sql(f"SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE q.turma_id IN('{t1}','{t2}') AND v.status='arquivada' AND q.disciplina_id='{generic}'")=="2"
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE action='LANGUAGE_CURRICULUM_TRANSITION' AND entity_id='{new}'")=="1"
assert sql(f"SELECT md5(string_agg(avaliacao_modelo_snapshot::text,',' ORDER BY id)) FROM public.turma_disciplinas WHERE id IN ('{o1}','{o2}')")==snapshot_fingerprint
committed=before()
assert_conflict(rpc(rpcname,token2,body),{"LANGUAGE_TRANSITION_SOURCE_CHANGED"})
assert before()==committed
sql(f"DELETE FROM auth.sessions WHERE id='{sid1}' AND user_id='{uid1}'")
code,res=rpc(rpcname,token1,{**body,"p_expected":new})
assert 400<=code<500 and res.get("code")=="42501",(code,res)
print("PASS: independent signed sessions, tenant/teacher denial, canonical lock conflict, one winner, immutable schedule history, revoked session")
