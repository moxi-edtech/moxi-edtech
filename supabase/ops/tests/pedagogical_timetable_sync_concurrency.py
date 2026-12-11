"""Independent PG17 transactions, synthetic fixture identities only."""
from pathlib import Path
import subprocess

s="a7000000-0000-4000-8000-000000000001"
t="a7000000-0000-4000-8000-000000000004"
d="a7000000-0000-4000-8000-000000000013"
m="a7000000-0000-4000-8000-000000000014"
old="a7000000-0000-4000-8000-000000000024"
new="a7000000-0000-4000-8000-000000000042"
actor="a7000000-0000-4000-8000-000000000020"
admin="a7000000-0000-4000-8000-000000000022"
slot="a7000000-0000-4000-8000-000000000030"
psql=["psql","-XAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
def run(sql):
    r=subprocess.run(psql,input=sql,text=True,capture_output=True,timeout=10)
    assert r.returncode==0,r.stderr
    return r.stdout.strip()
def auth(uid=actor,role="diretor_pedagogico"):
    return f"""SET ROLE authenticated;
SELECT set_config('fixture.actor','{uid}',false),set_config('fixture.tenant','{s}',false),set_config('fixture.live','true',false),set_config('fixture.role','{role}',false);"""
# Reuse exact synthetic setup prefix of the rollback-only assertions; no hosted data.
prefix=Path("supabase/ops/tests/pedagogical_timetable_sync_assertions.sql").read_text().split("SET LOCAL ROLE authenticated;",1)[0]
run(prefix+f"""
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_timetable_sync_enabled=true WHERE school_id='{s}';
COMMIT;
""")
run(auth()+f"""
BEGIN;
SELECT public.upsert_quadro_horarios_versao_atomic('{s}','{t}',
public.ensure_horario_versao('{s}','{t}',NULL,'draft'),
jsonb_build_array(jsonb_build_object('disciplina_id','{d}','slot_id','{slot}')),true,true);
COMMIT;
""")
first=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    first.stdin.write(auth()+f"\nBEGIN;\nSELECT * FROM public.trocar_professor_turma_disciplina_atomic('{s}','{t}','{m}','{old}','{new}');\nSELECT 'locked';\n")
    first.stdin.flush()
    while True:
        line=first.stdout.readline()
        if not line: raise RuntimeError(first.stderr.read())
        if line.strip()=="locked": break
    # A concurrent removal must fail immediately, without a second version.
    rival=subprocess.run(psql,input=auth()+f"\nSELECT public.remove_teacher_assignment_atomic('{s}','{t}','{d}','{old}');\n",capture_output=True,text=True,timeout=5)
    assert rival.returncode!=0 and "PT409" in rival.stderr,rival.stderr
    first.stdin.write("COMMIT;\n\\q\n")
    first.stdin.flush()
    assert first.wait(timeout=5)==0,first.stderr.read()
    result=run(f"""SELECT
      (SELECT count(*) FROM public.horario_versoes WHERE escola_id='{s}' AND turma_id='{t}' AND status='publicada'),
      (SELECT count(*) FROM public.horario_versoes WHERE escola_id='{s}' AND turma_id='{t}' AND status='arquivada'),
      (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE v.status='publicada' AND q.escola_id='{s}' AND q.turma_id='{t}' AND q.professor_id='{new}'),
      (SELECT count(*) FROM public.turma_disciplinas_professores WHERE escola_id='{s}' AND turma_id='{t}' AND professor_id='{new}'),
      (SELECT count(*) FROM internal.teacher_timetable_sync_queue);""")
    assert result=="1|1|1|1|0",result
    stale=subprocess.run(psql,input=auth()+f"\nSELECT public.remove_teacher_assignment_atomic('{s}','{t}','{d}','{old}');\n",capture_output=True,text=True,timeout=5)
    assert stale.returncode!=0 and "TEACHER_REMOVE_PREVIOUS_MISMATCH" in stale.stderr,stale.stderr
    # Existing legacy synchronization remains usable after the DP-specific migration.
    run(auth(admin,"admin_escola")+f"\nSELECT * FROM public.trocar_professor_turma_disciplina_atomic('{s}','{t}','{m}','{new}','{old}');\n")
    result=run(f"""SELECT
      (SELECT count(*) FROM public.horario_versoes WHERE escola_id='{s}' AND turma_id='{t}' AND status='publicada'),
      (SELECT count(*) FROM public.horario_versoes WHERE escola_id='{s}' AND turma_id='{t}' AND status='arquivada'),
      (SELECT count(*) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id WHERE v.status='publicada' AND q.escola_id='{s}' AND q.turma_id='{t}' AND q.professor_id='{old}'),
      (SELECT count(*) FROM internal.teacher_timetable_sync_queue);""")
    assert result=="1|2|1|0",result
    print("PASS independent official sync transactions: immediate PT409, one committed version, stale CAS denied, legacy sync retained")
finally:
    if first.poll() is None: first.kill()
