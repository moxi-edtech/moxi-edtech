"""Disposable local GoTrue/PostgREST acceptance test. No hosted project credentials."""
import json, secrets, subprocess, uuid, time
from urllib import request, error
from urllib.parse import urlparse
from datetime import datetime, timedelta, timezone

config = json.loads(subprocess.check_output(["supabase","status","-o","json"], text=True))
base, db = config["API_URL"], config["DB_URL"]
assert all(urlparse(u).hostname in ("localhost","127.0.0.1","::1") for u in (base,db))
anon = config["ANON_KEY"]
def sql(query):
    return subprocess.check_output(["psql",db,"-XAt","-v","ON_ERROR_STOP=1","-c",query],text=True).strip()
def http(path, token, body=None, method="POST"):
    req = request.Request(base+path,data=None if body is None else json.dumps(body).encode(),method=method,
        headers={"apikey":anon,"Authorization":"Bearer "+token,"Content-Type":"application/json","Prefer":"return=representation"})
    try:
        with request.urlopen(req,timeout=30) as res:
            data=res.read()
            return res.status,json.loads(data) if data else None
    except error.HTTPError as exc:
        return exc.code,json.loads(exc.read())
def ok(res):
    assert 200<=res[0]<300,res
    return res[1]
def deny(res):
    # A missing RPC, malformed request or missing fixture is not an authorization success.
    assert res==(200,[]) or (400<=res[0]<500 and isinstance(res[1],dict) and res[1].get("code") in ("42501","22023","23505")),res
def actor(role, school):
    email=f"fixture-{uuid.uuid4().hex}@example.com"
    password=secrets.token_urlsafe(30)+"Aa!1"
    ok(http("/auth/v1/signup",anon,{"email":email,"password":password}))
    session=ok(http("/auth/v1/token?grant_type=password",anon,{"email":email,"password":password}))
    uid=str(uuid.UUID(session["user"]["id"]))
    sql(f"INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('{school}','{uid}','{role}'); INSERT INTO public.profiles(user_id) VALUES('{uid}')")
    return uid,session["access_token"]
def rpc(name, token, body):
    return http("/rest/v1/rpc/"+name,token,body)
def ident(n):
    return str(uuid.UUID("00000000-0000-4000-8000-"+str(n).zfill(12)))

school,other,year,next_year=map(ident,(1,2,31,32))
a,b,c=map(ident,(101,102,103))
director_id,director=actor("diretor",school)
finance_id,finance=actor("admin_financeiro",school)
teacher_id,teacher=actor("professor",school)
foreign_id,foreign=actor("admin_financeiro",other)
sql(f"""INSERT INTO public.escolas(id,config_portal_admissao) VALUES('{school}','{{"other_setting":"preserved"}}'),('{other}','{{}}');
INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES('{year}','{school}',2026,current_date-90,current_date+90,true),('{next_year}','{school}',2027,current_date+91,current_date+450,false);
INSERT INTO public.alunos(id,escola_id,nome,pai_nome,mae_nome,encarregado_nome,encarregado_telefone) VALUES
('{a}','{school}','Aluno A','Pai Exemplo','Mae Exemplo','Tutor Exemplo','923456789'),
('{b}','{school}','Aluno B','Pai Exemplo','Mae Exemplo','Tutor Exemplo','923456789'),
('{c}','{other}','Aluno externo','Pai Exemplo','Mae Exemplo','Tutor Exemplo','923456789');
INSERT INTO public.matriculas(id,escola_id,aluno_id,ano_letivo,session_id) VALUES('{ident(301)}','{school}','{a}',2026,'{year}'),('{ident(302)}','{school}','{b}',2026,'{year}');
INSERT INTO public.financeiro_politicas_desconto_familiar VALUES('{school}','{year}',true,2,10);
INSERT INTO public.mensalidades(id,escola_id,aluno_id,matricula_id,valor,valor_previsto,valor_original,data_vencimento) VALUES
('{ident(401)}','{school}','{a}','{ident(301)}',10000,10000,10000,current_date),
('{ident(402)}','{school}','{b}','{ident(302)}',10000,10000,10000,current_date),
('{ident(403)}','{school}','{b}','{ident(302)}',10000,10000,10000,current_date+30);
INSERT INTO public.documentos_emitidos(escola_id,mensalidade_id) VALUES('{school}','{ident(403)}');""")
# The lookup must work under the original restricted executor, without Auth access.
assert sql("SELECT NOT has_schema_privilege('klasse_family_lookup_executor','auth','USAGE') AND NOT has_table_privilege('klasse_family_lookup_executor','auth.users','SELECT') AND NOT has_table_privilege('klasse_family_lookup_executor','auth.sessions','SELECT') AND NOT pg_has_role('authenticated','klasse_family_lookup_executor','MEMBER') AND NOT (SELECT rolbypassrls OR rolcanlogin FROM pg_roles WHERE rolname='klasse_family_lookup_executor')")=="t"
lookup={"p_escola_id":school,"p_aluno_id":a}
for attempt in range(20):
    res=rpc("klasse_sugerir_irmaos_v1",finance,lookup)
    if res[0]==200:break
    assert res[0] in (404,503),res
    time.sleep(1)
assert {r["aluno_id"] for r in ok(res)}=={b},res
assert rpc("klasse_sugerir_irmaos_v1",foreign,lookup)==(403,{"code":"42501","details":None,"hint":None,"message":"FORBIDDEN"})
assert rpc("klasse_sugerir_irmaos_v1",teacher,lookup)==(403,{"code":"42501","details":None,"hint":None,"message":"FORBIDDEN"})
deny(http("/rest/v1/alunos?select=family_pai_key",finance,method="GET"))
batch={"p_escola_id":school,"p_alunos":[a,b],"p_agregado_id":None,"p_confirmado":True,"p_nome":"Familia"}
deny(rpc("klasse_associar_agregado_lote_v1",finance,{**batch,"p_alunos":[a,c]}))
assert sql("SELECT count(*) FROM public.financeiro_agregados_membros")=="0"
group=ok(rpc("klasse_associar_agregado_lote_v1",finance,batch))["agregado_id"]
assert sql("SELECT count(*) FROM public.financeiro_agregados_membros")=="2"
assert sql(f"SELECT count(*) FROM public.mensalidades WHERE id IN ('{ident(401)}','{ident(402)}') AND valor=9000")=="2"
assert sql(f"SELECT valor=10000 FROM public.mensalidades WHERE id='{ident(403)}'")=="t"
deny(rpc("klasse_associar_agregado_lote_v1",finance,batch))
print("PASS: signed family lookup, tenant/role denials, batch and fiscal protection")
now=datetime.now(timezone.utc)
intake={"p_escola_id":school,"p_ano_letivo":2027,"p_data_inicio":(now+timedelta(days=1)).isoformat(),"p_data_fim":(now+timedelta(days=10)).isoformat()}
deny(rpc("klasse_abrir_ingresso_proximo_ano_v1",teacher,intake))
deny(rpc("klasse_abrir_ingresso_proximo_ano_v1",foreign,intake))
opened=ok(rpc("klasse_abrir_ingresso_proximo_ano_v1",finance,intake))
assert opened["janela_agendada"] and not opened["rematriculas_abertas"],opened
assert sql(f"SELECT config_portal_admissao->>'ano_letivo_formais_aberto' FROM public.escolas WHERE id='{school}'")=="2027"
print("PASS: signed intake and scheduled window")
baseline=json.loads(sql(f"SELECT config_portal_admissao FROM public.escolas WHERE id='{school}'"))
next_config={**baseline,"public_admission_cutover":{"year":2027,"starts_on":(now+timedelta(days=30)).date().isoformat()}}
write={"p_escola_id":school,"p_action":"config","p_payload":next_config,"p_expected":baseline}
assert ok(rpc("klasse_governance_write_v1",director,write))["config"]==next_config
assert rpc("klasse_governance_write_v1",director,write)[0]==409
deny(http(f"/rest/v1/escolas?id=eq.{school}",director,{"config_portal_admissao":baseline},method="PATCH"))
assert ok(rpc("klasse_abrir_ingresso_proximo_ano_v1",director,intake))["candidaturas_agendadas"]
assert json.loads(sql(f"SELECT config_portal_admissao FROM public.escolas WHERE id='{school}'"))==next_config
print("PASS: signed canonical writer, stale CAS, direct write denial and schedule preservation")


class_id,course,classe,subject,curriculum,matrix,link,professor_id,assessment=map(ident,range(201,210))
sql(f"""INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo,session_id) VALUES('{class_id}','{school}','{course}','{classe}','{year}',2026,'{year}');
INSERT INTO public.disciplinas_catalogo VALUES('{subject}','{school}','Matematica');
INSERT INTO public.curso_curriculos(id,escola_id,ano_letivo_id,status) VALUES('{curriculum}','{school}','{year}','published');
INSERT INTO public.curso_matriz VALUES('{matrix}','{school}','{curriculum}','{subject}','{subject}',true,'{course}','{classe}');
INSERT INTO public.professores VALUES('{professor_id}','{school}','{teacher_id}');
INSERT INTO public.turma_disciplinas VALUES('{link}','{school}','{class_id}','{matrix}','{subject}','{professor_id}');
INSERT INTO public.avaliacoes VALUES('{assessment}','{school}','{link}',1);
INSERT INTO public.periodos_letivos(escola_id,ano_letivo_id,tipo,numero,data_inicio,data_fim,trava_notas_em) VALUES('{school}','{year}','TRIMESTRE',1,current_date-60,current_date-1,now()-interval '1 day');""")
now=datetime.now(timezone.utc)
grant={"escola_id":school,"turma_id":class_id,"disciplina_id":subject,"disciplina_catalogo_id":subject,"trimestre":1,"user_id":teacher_id,"motivo":"Rectificacao autorizada","expira_em":(now+timedelta(hours=4)).isoformat(),"criado_por":director_id,"solicitado_por":None,"aprovado_por":director_id,"decidido_em":now.isoformat(),"ano_letivo_id":year,"status":"APROVADO","decisao_motivo":"Rectificacao autorizada"}
path="/rest/v1/excecoes_pauta"
deny(http(path,teacher,{**grant,"criado_por":teacher_id,"aprovado_por":teacher_id}))
deny(http(path,director,{**grant,"user_id":foreign_id}))
deny(http(path,director,{**grant,"decisao_motivo":None}))
row=ok(http(path,director,grant))[0]
items=ok(http(path+"?id=eq."+row["id"],teacher,method="GET"))
assert len(items)==1 and items[0]["user_id"]==teacher_id
deny(http(path+"?id=eq."+row["id"],foreign,method="GET"))
ok(http("/rest/v1/notas",teacher,{"escola_id":school,"avaliacao_id":assessment,"nota":16}))
now=datetime.now(timezone.utc).isoformat()
revoked=ok(http(path+"?id=eq."+row["id"],director,{"status":"EXPIRADO","aprovado_por":director_id,"decidido_em":now,"decisao_motivo":"Revogado pela Direcao","expira_em":now},method="PATCH"))
assert revoked[0]["status"]=="EXPIRADO"
deny(http("/rest/v1/notas",teacher,{"escola_id":school,"avaliacao_id":assessment,"nota":17}))
print("PASS: signed exception, beneficiary visibility, grade write and revocation")
ok(http("/auth/v1/logout?scope=local",finance))
deny(rpc("klasse_associar_agregado_lote_v1",finance,{**batch,"p_agregado_id":group}))
deny(rpc("klasse_abrir_ingresso_proximo_ano_v1",finance,intake))
assert rpc("klasse_sugerir_irmaos_v1",finance,lookup)==(403,{"code":"42501","details":None,"hint":None,"message":"FORBIDDEN"})
print("PASS: old signed token denied after real logout")

# Real platform-admin login; authority is assigned only by the disposable fixture owner.
support_id,support=actor("super_admin",school)
sql(f"INSERT INTO public.fixture_platform_admins VALUES('{support_id}')")
repair_class,foreign_class,foreign_year=map(ident,(501,502,503))
sql(f"""INSERT INTO public.anos_letivos(id,escola_id,ano,data_inicio,data_fim,ativo) VALUES('{foreign_year}','{other}',2026,current_date-90,current_date+90,true);
INSERT INTO public.turmas(id,escola_id,curso_id,classe_id,ano_letivo_id,ano_letivo,session_id) VALUES
('{repair_class}','{school}','{course}','{classe}','{year}',2026,NULL),
('{foreign_class}','{other}','{course}','{classe}','{foreign_year}',2026,NULL);
UPDATE public.matriculas SET session_id=NULL,turma_id='{class_id}' WHERE id='{ident(301)}';""")
preview={"p_escola_id":school}
name="klasse_admin_academic_integrity_v1"
deny(rpc(name,director,preview))
deny(rpc(name,teacher,preview))
deny(rpc(name,foreign,preview))
result=ok(rpc(name,support,preview))
assert result["eligible_turmas"]==1 and result["eligible_matriculas"]==1,result
assert result["escola_id"]==school and result["ano_letivo_id"]==year,result
payload={**preview,"p_ano_letivo_id":year,"p_apply":True,"p_reason":"Synthetic support repair acceptance","p_expected_turmas":1,"p_expected_matriculas":1}
deny(rpc(name,director,payload))
deny(rpc(name,support,{**payload,"p_ano_letivo_id":foreign_year}))
started=time.monotonic()
stale=rpc(name,support,{**payload,"p_expected_turmas":2})
elapsed=time.monotonic()-started
assert stale[0]==409 and stale[1].get("code")=="PT409" and stale[1].get("message")=="ACADEMIC_SUPPORT_PREVIEW_CHANGED",stale
assert elapsed<5, f"stale preview took {elapsed:.3f}s"
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE actor_id='{support_id}' AND action='ACADEMIC_SUPPORT_LINK_REPAIR'")=="0"
print(f"PASS: exact HTTP 409 PT409 in {elapsed:.3f}s; no audit or repair")
assert sql(f"SELECT session_id IS NULL FROM public.turmas WHERE id='{repair_class}'")=="t"
applied=ok(rpc(name,support,payload))
assert applied["fixed_turmas"]==1 and applied["fixed_matriculas"]==1,applied
assert sql(f"SELECT session_id IS NULL FROM public.turmas WHERE id='{foreign_class}'")=="t"
assert sql(f"SELECT valor=10000 FROM public.mensalidades WHERE id='{ident(403)}'")=="t"
assert sql(f"SELECT count(*) FROM public.audit_logs WHERE actor_id='{support_id}' AND action='ACADEMIC_SUPPORT_LINK_REPAIR'")=="1"
assert sql("SELECT NOT has_function_privilege('authenticated','public.fix_academic_session_ids(uuid)','EXECUTE') AND NOT has_function_privilege('authenticated','public.remediate_cutover_gaps(uuid,text,boolean)','EXECUTE')")=="t"
ok(http("/auth/v1/logout?scope=local",support))
deny(rpc(name,support,preview))
print("PASS: signed Super Admin authority, wrong tenant/year denial, safe repair, audit, legacy ACL and revoked session")
