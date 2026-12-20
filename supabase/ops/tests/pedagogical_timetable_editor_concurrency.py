"""Disposable PG17 independent sessions: editor vs editor and official assignment sync."""
import subprocess
import re
s="a7000000-0000-4000-8000-000000000001"
t="a7000000-0000-4000-8000-000000000007"
t2="a7000000-0000-4000-8000-000000000004"
y="a7000000-0000-4000-8000-000000000003"
d="a7000000-0000-4000-8000-000000000013"
m="a7000000-0000-4000-8000-000000000014"
old="a7000000-0000-4000-8000-000000000024"
new="a7000000-0000-4000-8000-000000000042"
actor="a7000000-0000-4000-8000-000000000020"
slot="a7000000-0000-4000-8000-000000000031"
psql=["psql","-XAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
def run(sql):
    r=subprocess.run(psql,input=sql,text=True,capture_output=True,timeout=10)
    assert r.returncode==0,r.stderr
    return r.stdout.strip()
def auth():
    return f"""SET ROLE authenticated;
SELECT set_config('fixture.actor','{actor}',false),set_config('fixture.tenant','{s}',false),set_config('fixture.live','true',false),set_config('fixture.role','diretor_pedagogico',false);"""
def revision(turma):
    r=run(auth()+f"\nSELECT public.pedagogical_timetable_editor_v1('{s}','{turma}','{y}')->>'revision';").splitlines()[-1]
    assert re.fullmatch(r"[a-f0-9]{32}",r),r
    return r
def save(turma,rev,slot_id,teacher,publish="true"):
    return f"SELECT public.upsert_quadro_horarios_versao_atomic('{s}','{turma}','{y}','{rev}',jsonb_build_array(jsonb_build_object('slot_id','{slot_id}','disciplina_id','{d}','professor_id','{teacher}')),{publish});"
run(f"UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_timetable_editor_enabled=true WHERE school_id='{s}';")
rev=revision(t)
first=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    first.stdin.write(auth()+"\nBEGIN;\n"+save(t,rev,slot,old)+"\nSELECT 'locked';\n")
    first.stdin.flush()
    while True:
        line=first.stdout.readline()
        if not line: raise RuntimeError(first.stderr.read())
        if line.strip()=="locked": break
    rival=subprocess.run(psql,input=auth()+"\n"+save(t,rev,slot,old),capture_output=True,text=True,timeout=5)
    assert rival.returncode!=0 and "PT409" in rival.stderr,rival.stderr
    first.stdin.write("COMMIT;\n\\q\n");first.stdin.flush()
    assert first.wait(timeout=5)==0,first.stderr.read()
    stale=subprocess.run(psql,input=auth()+"\n"+save(t,rev,slot,old),capture_output=True,text=True,timeout=5)
    assert stale.returncode!=0 and "PT409" in stale.stderr,stale.stderr
    assert run(f"SELECT count(*) FROM public.horario_versoes WHERE escola_id='{s}' AND turma_id='{t}' AND status='publicada';")=="1"
    r2=revision(t2)
    run(auth()+f"\nSELECT public.trocar_professor_turma_disciplina_atomic('{s}','{t2}','{m}','{old}','{new}');")
    stale=subprocess.run(psql,input=auth()+"\n"+save(t2,r2,"a7000000-0000-4000-8000-000000000030",old),capture_output=True,text=True,timeout=5)
    assert stale.returncode!=0 and "PT409" in stale.stderr,stale.stderr
    assert run(f"SELECT count(*) FROM internal.pedagogical_manual_timetable_context;")=="0"
    print("PASS independent editor transactions: immediate PT409, stale official after assignment sync denied, context drained")
finally:
    if first.poll() is None: first.kill()
