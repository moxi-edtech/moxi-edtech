"""Real GoTrue login and signed PostgREST requests. Disposable fixture only."""
import json, secrets, subprocess, uuid, time
from urllib import request,error
from urllib.parse import urlparse
s=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base,db=s["API_URL"],s["DB_URL"]
assert urlparse(base).hostname in ("127.0.0.1","localhost","::1")
assert urlparse(db).hostname in ("127.0.0.1","localhost","::1")
anon,service=s["ANON_KEY"],s["SERVICE_ROLE_KEY"]
def sql(q):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",q],text=True).strip()
def ident(n):return str(uuid.UUID("00000000-0000-4000-8000-"+str(n).zfill(12)))
def http(path,token,body=None,method="POST",key=anon):
    req=request.Request(base+path,data=None if body is None else json.dumps(body).encode(),method=method,
        headers={"apikey":key,"Authorization":"Bearer "+token,"Content-Type":"application/json","Prefer":"return=representation"})
    try:
        with request.urlopen(req,timeout=30) as res:
            raw=res.read();return res.status,json.loads(raw) if raw else None
    except error.HTTPError as exc:
        return exc.code,json.loads(exc.read())
def rpc(name,token,body):return http("/rest/v1/rpc/"+name,token,body)
def actor(role,school):
    email=f"curriculum-{uuid.uuid4().hex}@example.invalid"
    pw=secrets.token_urlsafe(32)+"Aa!1"
    code,res=http("/auth/v1/admin/users",service,{"email":email,"password":pw,"email_confirm":True,"app_metadata":{"escola_id":school}},key=service)
    assert code in (200,201),code
    uid=str(uuid.UUID((res.get("user") or res)["id"]))
    sql(f"INSERT INTO public.escola_users VALUES('{school}','{uid}','{role}')")
    code,res=http("/auth/v1/token?grant_type=password",anon,{"email":email,"password":pw})
    assert code==200,code
    return uid,res["access_token"]
def deny(res):assert 400<=res[0]<500 or res==(200,[]),res
school,other,year=ident(1),ident(2),ident(31)
# Setup synthetic class/preset rows with real users, no existing real-school data.
sql(f"""INSERT INTO public.cursos(id,escola_id,nome,codigo,curriculum_key,is_custom) VALUES
('{ident(901)}','{school}','Modelo manual','HM',NULL,true),
('{ident(902)}','{school}','Modelo associado','HA','esg_puniv_cej',false);
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id) VALUES
('{ident(911)}','{school}','{ident(901)}','12ª Classe','{year}'),
('{ident(912)}','{school}','{ident(902)}','12ª Classe','{year}');
INSERT INTO public.curriculum_preset_subjects(id,preset_id,grade_level,name,weekly_hours,conta_para_media_med,is_active,subject_type)
VALUES('{ident(931)}','esg_puniv_cej','12ª Classe','Disciplina HTTP',4,true,true,'core');""")
uid,ped=actor("diretor_pedagogico",school)
_,general=actor("diretor",school)
_,teacher=actor("professor",school)
_,foreign=actor("diretor_pedagogico",other)
def prep(course,cls,model=None):
    return {"p_escola_id":school,"p_curso_id":ident(course),"p_classe_id":ident(cls),"p_ano_letivo_id":year,**({"p_model":model} if model else {})}
name="curriculo_ensure_editable_class"
deny(rpc(name,teacher,prep(901,911,"esg_puniv_cej")))
deny(rpc(name,foreign,prep(901,911,"esg_puniv_cej")))
deny(rpc(name,ped,prep(901,911,"inventado")))
code,res=rpc(name,ped,prep(901,911,"esg_puniv_cej"));assert code==200 and res["source"]=="preset",(code,res)
first=res["draftCurriculoId"]
code,res=rpc(name,general,prep(902,912));assert code==200 and res["source"]=="preset",(code,res)
second=res["draftCurriculoId"]
body={"p_escola_id":school,"p_ano_letivo_id":year,"p_source_id":None,"p_expected":None,"p_draft_only":True,"p_scopes":[{"cursoId":ident(901),"classeId":ident(911),"draftOnly":True},{"cursoId":ident(902),"classeId":ident(912),"draftOnly":True}],"p_subjects":[{"nome":"Complemento HTTP","carga":3,"classificacao":"core"}]}
batch="curriculo_self_service_batch_v1"
code,res=rpc(batch,ped,body);assert code==200 and res["revision"],(code,res)
revision=res["revision"]
deny(rpc(batch,teacher,{**body,"p_expected":revision}))
deny(rpc(batch,foreign,{**body,"p_expected":revision}))
code,res=rpc(batch,general,{**body,"p_expected":revision});assert code==200 and res["draftOnly"] and res["published"]==[],(code,res)
assert sql(f"SELECT count(*) FROM public.curso_curriculos WHERE id IN('{first}','{second}') AND status='draft'")=="2"
deny(http("/rest/v1/curso_matriz?curso_curriculo_id=eq."+first,ped,{"carga_horaria_semanal":1},method="PATCH"))
sql(f"DELETE FROM auth.sessions WHERE user_id='{uid}'")
deny(rpc(name,ped,prep(901,911)))
print("PASS: real GoTrue sessions, both directors, tenant/teacher denial, stale session, draft batch and direct DML boundary")
