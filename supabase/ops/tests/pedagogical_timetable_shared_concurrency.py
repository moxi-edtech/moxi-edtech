"""Disposable PostgreSQL 17: two different institutional actors, real RPCs.
Never run against a hosted school database.
"""
import os
import json
import subprocess

assert os.environ.get("PGDATABASE")=="setup_resolution_fixture", "disposable fixture only"
s="a7000000-0000-4000-8000-000000000001"
t="a7000000-0000-4000-8000-000000000007"
y="a7000000-0000-4000-8000-000000000003"
d="a7000000-0000-4000-8000-000000000013"
dp="a7000000-0000-4000-8000-000000000020"
dg="a7000000-0000-4000-8000-000000000022"
slots=["a7000000-0000-4000-8000-000000000030","a7000000-0000-4000-8000-000000000031"]
psql=["psql","-XAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
def run(sql):
    r=subprocess.run(psql,input=sql,text=True,capture_output=True,timeout=15)
    assert r.returncode==0,r.stderr
    return r.stdout.strip().splitlines()[-1]
def auth(uid,role):
    return f"""SET ROLE authenticated;
SELECT set_config('fixture.actor','{uid}',false),set_config('fixture.tenant','{s}',false),set_config('fixture.live','true',false),set_config('fixture.role','{role}',false);"""
actors=[auth(dg,"admin_financeiro"),auth(dp,"diretor_pedagogico")]
def read(actor,school=s,turma=t,year=y):
    return json.loads(run(actor+f"\nSELECT public.pedagogical_timetable_editor_v1('{school}','{turma}','{year}');"))
def save(rev,slot):
    return f"SELECT public.upsert_quadro_horarios_versao_atomic('{s}','{t}','{y}','{rev}',jsonb_build_array(jsonb_build_object('slot_id','{slot}','disciplina_id','{d}','professor_id',NULL,'sala_id',NULL)),true);"
def denied(sql,code):
    r=subprocess.run(psql,input=sql,text=True,capture_output=True,timeout=5)
    assert r.returncode!=0 and code in r.stderr,r.stderr
run(f"""UPDATE public.escola_users SET papel='admin_financeiro' WHERE escola_id='{s}' AND user_id='{dg}';
INSERT INTO public.escola_user_polos SELECT escola_id,'{dg}'::uuid,polo_id FROM public.escola_turma_polos WHERE escola_id='{s}' AND turma_id='{t}' ON CONFLICT DO NOTHING;
SELECT 'ready';""")
# Existing official from previous fixture. Opening an empty placeholder must not erase it.
before=read(actors[0])
assert before["official_id"] and before["items"],before
run(actors[0]+f"\nSELECT public.ensure_horario_versao('{s}','{t}',NULL,'draft');")
placeholder=read(actors[1])
assert placeholder["source_id"]==before["official_id"] and placeholder["items"]==before["items"],placeholder
for index in range(2):
    winner,loser=actors[index],actors[1-index]
    a,b=read(winner),read(loser)
    assert a["revision"]==b["revision"] and a["items"]==b["items"],(a,b)
    previous=a["official_id"]
    first=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        first.stdin.write(winner+"\nBEGIN;\n"+save(a["revision"],slots[index])+"\nSELECT 'locked';\n");first.stdin.flush()
        while True:
            line=first.stdout.readline()
            if not line: raise RuntimeError(first.stderr.read())
            if line.strip()=="locked": break
        denied(loser+"\n"+save(b["revision"],slots[1-index]),"PT409")
        first.stdin.write("COMMIT;\n\\q\n");first.stdin.flush()
        assert first.wait(timeout=5)==0,first.stderr.read()
    finally:
        if first.poll() is None: first.kill()
    denied(loser+"\n"+save(b["revision"],slots[1-index]),"PT409")
    result=read(loser)
    assert result["official_id"]!=previous and result["draft_id"] is None and result["items"][0]["slot_id"]==slots[index],result
    assert run(f"SELECT count(*) FROM public.horario_versoes WHERE escola_id='{s}' AND turma_id='{t}' AND status='publicada';")=="1"
    assert run(f"SELECT status FROM public.horario_versoes WHERE id='{previous}';")=="arquivada"
    assert run("SELECT count(*) FROM internal.pedagogical_manual_timetable_context;")=="0"
    print("PASS winner="+("Direcção-Geral" if index==0 else "Pedagógico")+"; concurrent and stale loser denied; one official; prior official archived")
for actor in actors:
    denied(actor+f"\nSELECT public.pedagogical_timetable_editor_v1('{s}','a7000000-0000-4000-8000-000000000005','{y}');","42501")
    denied(actor+f"\nSELECT public.pedagogical_timetable_editor_v1('a7000000-0000-4000-8000-000000000002','{t}','{y}');","42501")
    denied(actor+f"\nSELECT public.pedagogical_timetable_editor_v1('{s}','{t}','a7000000-0000-4000-8000-000000000099');","42501")
print("PASS same revision contract, both role orderings, tenant/year/polo isolation")
