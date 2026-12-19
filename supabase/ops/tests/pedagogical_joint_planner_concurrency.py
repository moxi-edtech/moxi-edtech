"""Disposable PG17 only: independent authenticated timetable sessions and the real publisher."""
import json
import os
import subprocess

assert os.environ.get("PGDATABASE") == "setup_resolution_fixture"
s="a7000000-0000-4000-8000-000000000001"
y="a7000000-0000-4000-8000-000000000003"
dp="a7000000-0000-4000-8000-000000000020"
a="a7000000-0000-4000-8000-000000000096"
b="a7000000-0000-4000-8000-000000000097"
other="07830000-0000-4000-8000-000000000004"
source_class="a7000000-0000-4000-8000-000000000005"
history="a7000000-0000-4000-8000-000000000013"
mx="a7000000-0000-4000-8000-000000000014"
lead="a7000000-0000-4000-8000-000000000100"
ef="07830000-0000-4000-8000-000000000013"
ef_matrix="07830000-0000-4000-8000-000000000023"
ef_teacher="07830000-0000-4000-8000-000000000101"
session_a="a7000000-0000-4000-8000-000000000098"
session_b="a7000000-0000-4000-8000-000000000995"
psql=["psql","-XAtq","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]

def invoke(script):
    return subprocess.run(psql,input=script,text=True,capture_output=True,timeout=25)

def ok(script):
    r=invoke(script)
    assert r.returncode==0,r.stderr
    return r.stdout.strip().splitlines()[-1]

def expect_stale(script):
    r=invoke(script)
    assert r.returncode!=0 and "PT409: JOINT_REPAIR_STALE" in r.stderr,r.stderr

def auth(sid):
    claims=json.dumps({"role":"authenticated","sub":dp,"session_id":sid})
    return f"""SET ROLE authenticated;
SELECT set_config('fixture.tenant','{s}',false),set_config('fixture.live','true',false),
 set_config('fixture.role','diretor_pedagogico',false),set_config('fixture.actor','{dp}',false),
 set_config('request.jwt.claim.sub','{dp}',false),set_config('request.jwt.claims','{claims}',false);
"""

def preview():
    return json.loads(ok(auth(session_a)+f"SELECT public.pedagogical_joint_coordinated_v1('{s}','{b}','{mx}','{lead}');"))

def replace_other(row):
    payload=json.dumps([row])
    return f"""SELECT public.upsert_quadro_horarios_versao_atomic('{s}','{other}','{y}',
  public.pedagogical_timetable_editor_v1('{s}','{other}','{y}')->>'revision','{payload}'::jsonb,true);"""

def confirm(token):
    assert len(token)==32 and all(ch in "0123456789abcdef" for ch in token), token
    return f"SELECT public.pedagogical_joint_coordinated_v1('{s}','{b}','{mx}','{lead}','{token}');"

def target_state():
    return ok(f"""SELECT jsonb_build_object('official',(
  SELECT id FROM public.horario_versoes WHERE escola_id='{s}' AND turma_id='{b}' AND status='publicada'),
  'professor',(SELECT professor_id FROM public.turma_disciplinas WHERE escola_id='{s}' AND turma_id='{b}' AND curso_matriz_id='{mx}'));""")

assert ok("SELECT current_database();")=="setup_resolution_fixture"
ok(f"""INSERT INTO auth.sessions(id,user_id,not_after) VALUES('{session_b}','{dp}',now()+interval '1 hour');
INSERT INTO public.turmas
SELECT (jsonb_populate_record(NULL::public.turmas,to_jsonb(t)||jsonb_build_object(
 'id','{other}'::uuid,'nome','Fixture independente','turma_codigo','P0-D'))).*
FROM public.turmas t WHERE t.escola_id='{s}' AND t.id='{source_class}';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT escola_id,'{other}',ano_letivo,polo_id FROM public.escola_turma_polos
 WHERE escola_id='{s}' AND turma_id='{source_class}' ON CONFLICT DO NOTHING;
INSERT INTO public.turma_disciplinas(escola_id,turma_id,curso_matriz_id)
VALUES('{s}','{other}','{ef_matrix}'),('{s}','{other}','{mx}') ON CONFLICT DO NOTHING;
SELECT 'ready';""")
baseline=preview()
orig=target_state()
independent={"slot_id":"07830000-0000-4000-8000-000000000039","disciplina_id":history,"professor_id":None,"sala_id":None}

# The unrelated writer is in a genuinely separate authenticated transaction
# and holds actual publication locks, not a test-only mock lock.
with subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True) as writer:
    try:
        writer.stdin.write(auth(session_b)+"\nBEGIN;\n"+replace_other(independent)+"\nSELECT 'held';\n")
        writer.stdin.flush()
        while True:
            line=writer.stdout.readline()
            assert line,writer.stderr.read()
            if line.strip()=="held": break
        expect_stale(auth(session_a)+confirm(baseline["confirmation"]))
        assert target_state()==orig
        writer.stdin.write("COMMIT;\n\\q\n")
        writer.stdin.flush()
        assert writer.wait(timeout=8)==0, writer.stderr.read()
    finally:
        if writer.poll() is None: writer.kill()

assert preview()==baseline, "unrelated publication invalidated a valid plan"
result=ok(auth(session_a)+"BEGIN;\n"+confirm(baseline["confirmation"])+"\nROLLBACK;")
assert json.loads(result)["joint_slots"]==3
assert target_state()==orig, "rolled-back confirmation changed production-like state"

# Independent board consumes a destination with the actual shared EF teacher.
# It is outside the repair's touched revisions: occupancy, not just CAS, must
# render the original confirmation stale when the current plan is rebuilt.
movement=next(r for r in baseline["alteracoes"] if r["disciplina"]=="Fixture Physical Education")
day=int(movement["dia_depois"])
start=movement["inicio_depois"]
end=movement["fim_depois"]
assert all(ch in "0123456789:." for ch in start+end)
slot=ok(f"""SELECT id FROM public.horario_slots WHERE escola_id='{s}' AND turno_id='matinal' AND retired_at IS NULL
  AND dia_semana={day} AND inicio='{start}'::time AND fim='{end}'::time;""")
ok(auth(session_b)+f"""SELECT public.assign_professor_turma_disciplina_atomic('{s}','{other}','{ef_matrix}','{ef_teacher}');""")
ok(auth(session_b)+replace_other({"slot_id":slot,"disciplina_id":ef,"professor_id":ef_teacher,"sala_id":None}))
expect_stale(auth(session_a)+confirm(baseline["confirmation"]))
assert target_state()==orig, "stale confirmation partially published"
print("PASS: live contention fails closed, unrelated completed publication preserves the original plan, outside teacher overlap invalidates it.")
