"""Signed HTTP on a local disposable Supabase only. No real school data."""
import json, secrets, subprocess, uuid
from urllib import request,error
from urllib.parse import urlparse
s=json.loads(subprocess.check_output(["supabase","status","-o","json"],text=True))
base,db=s["API_URL"],s["DB_URL"]
assert urlparse(base).hostname in {"127.0.0.1","localhost","::1"}
assert urlparse(db).hostname in {"127.0.0.1","localhost","::1"}
anon,service=s["ANON_KEY"],s["SERVICE_ROLE_KEY"]
def sql(q):return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",q],text=True).strip()
def ident(n):return str(uuid.UUID("62800000-0000-4000-8000-"+str(n).zfill(12)))
def call(path,token,body,key=anon):
    req=request.Request(base+path,data=json.dumps(body).encode(),method="POST",headers={"apikey":key,"Authorization":"Bearer "+token,"Content-Type":"application/json"})
    try:
        with request.urlopen(req,timeout=60) as res:return res.status,json.loads(res.read())
    except error.HTTPError as exc:return exc.code,json.loads(exc.read())
def actor(role,school):
    email=f"planning-{uuid.uuid4().hex}@example.invalid"
    pw=secrets.token_urlsafe(24)+"Aa!1"
    code,u=call("/auth/v1/admin/users",service,{"email":email,"password":pw,"email_confirm":True,"app_metadata":{"escola_id":school}},service)
    assert code in (200,201),code
    uid=str(uuid.UUID((u.get("user") or u)["id"]))
    sql(f"INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('{school}','{uid}','{role}'); INSERT INTO public.profiles VALUES('{uid}',NULL,'{role}');")
    code,result=call("/auth/v1/token?grant_type=password",anon,{"email":email,"password":pw})
    assert code==200,code
    return uid,result["access_token"]
def denied(result):assert result[0] in (400,401,403,404),result[0]
def stale(result):assert result[0]==409 and result[1].get("code")=="PT409" and result[1].get("message")=="TEACHER_PROPOSAL_CHANGED",(result[0],result[1])
school,foreign,year,t,c,cl,cv,mx,dc,academic,teacher,slot,room=(ident(i) for i in range(1,14))
sql(f"""
INSERT INTO public.escolas VALUES('{school}','activa',true,false,true,'{{}}'),('{foreign}','activa',true,false,true,'{{}}');
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES('{year}','{school}',2026,true,current_date-30,current_date+30);
INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,curso_id,classe_id,nome,status_fecho,status_validacao,sala,tempo_lectivo_minutos)
VALUES('{t}','{school}',2026,'{year}','{year}','{c}','{cl}','Turma HTTP','ABERTO','ativo','Sala HTTP',45);
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,curso_id,classe_id,status,version) VALUES('{cv}','{school}','{year}','{c}','{cl}','published',1);
INSERT INTO public.disciplinas_catalogo VALUES('{dc}','{school}','Matemática');
INSERT INTO public.curso_matriz(id,escola_id,disciplina_id,curso_curriculo_id,curso_id,classe_id,ativo,entra_no_horario,carga_horaria_semanal)
VALUES('{mx}','{school}','{dc}','{cv}','{c}','{cl}',true,true,3);
INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id,entra_no_horario,carga_horaria_semanal) VALUES('{school}','{t}','{mx}',true,3);
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo) VALUES('{slot}','{school}','matinal',1,1,'08:00','08:45',false);
INSERT INTO public.salas VALUES('{room}','{school}','Sala HTTP');
""")
uid,admin=actor("admin_escola",school)
prof_uid,prof=actor("professor",school)
_,narrow=actor("secretaria_financeiro",school)
_,other=actor("admin_escola",foreign)
sql(f"""
INSERT INTO public.teachers(id,escola_id,profile_id,nome_completo,carga_horaria_maxima,turnos_disponiveis) VALUES('{teacher}','{school}','{prof_uid}','Docente HTTP',24,ARRAY['Manhã']);
INSERT INTO public.professores(id,escola_id,profile_id) VALUES('{academic}','{school}','{prof_uid}');
INSERT INTO public.teacher_skills(escola_id,teacher_id,disciplina_id) VALUES('{school}','{teacher}','{dc}');
""")
snapshot="/rest/v1/rpc/school_timetable_planning_snapshot_v1"
params={"p_escola_id":school,"p_year":year}
denied(call(snapshot,anon,params));denied(call(snapshot,prof,params));denied(call(snapshot,narrow,params));denied(call(snapshot,other,params))
code,result=call(snapshot,admin,params)
assert code==200 and result["yearId"]==year and len(result["needs"])==1 and result["needs"][0]["unassigned"],(code,result)
assert result["faculty"][0]["id"]==academic
assert sql("SELECT count(*) FROM public.horario_versoes")=="0"
proposal="/rest/v1/rpc/school_teacher_proposals_v1"
code,result=call(proposal,admin,{**params,"p_turma":t})
assert code==200 and result["items"][0]["candidates"][0]["professorId"]==academic,(code,result)
confirm="/rest/v1/rpc/school_teacher_confirm_proposal_v1"
body={**params,"p_turma":t,"p_matrix":mx,"p_professor":academic}
sql(f"UPDATE public.teachers SET turnos_disponiveis=ARRAY['Noite'] WHERE id='{teacher}'")
stale(call(confirm,admin,body))
assert sql(f"SELECT count(*) FROM public.turma_disciplinas WHERE turma_id='{t}' AND professor_id IS NOT NULL")=="0"
assert sql(f"SELECT count(*) FROM public.turma_disciplinas_professores WHERE turma_id='{t}'")=="0"
sql(f"UPDATE public.teachers SET turnos_disponiveis=ARRAY['Manhã'] WHERE id='{teacher}'")
code,result=call(confirm,admin,body);assert code==200 and len(result)==1,(code,result)
code,result=call(snapshot,admin,params);assert code==200 and result["needs"][0]["professor_id"]==academic,(code,result)
stale(call(confirm,admin,body))
assert sql(f"SELECT count(*) FROM public.turma_disciplinas_professores WHERE turma_id='{t}' AND professor_id='{academic}'")=="1"
sql(f"DELETE FROM auth.sessions WHERE user_id='{uid}'")
denied(call(snapshot,admin,params))
assert sql("SELECT count(*) FROM public.horario_versoes")=="0"
assert sql("SELECT count(*) FROM public.quadro_horarios")=="0"
print("PASS signed HTTP: tenant, roles, revocation, read-only planning, stale proposal and canonical assignment")
