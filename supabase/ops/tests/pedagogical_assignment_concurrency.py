"""Two independent PostgreSQL connections; conflict must not retry or overwrite."""
import subprocess
s="a7000000-0000-4000-8000-000000000001"
y="a7000000-0000-4000-8000-000000000003"
t="a7000000-0000-4000-8000-000000000006"
m="a7000000-0000-4000-8000-000000000014"
p="a7000000-0000-4000-8000-000000000024"
auth=f"""SET ROLE authenticated;
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000020',false),set_config('fixture.tenant','{s}',false),set_config('fixture.live','true',false),set_config('fixture.role','diretor_pedagogico',false);"""
query=f"SELECT * FROM public.school_teacher_confirm_proposal_v1('{s}','{y}','{t}','{m}','{p}');"
psql=["psql","-XAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
first=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
 first.stdin.write(auth+"\nBEGIN;\n"+query+"\nSELECT 'locked';\n");first.stdin.flush()
 while True:
  line=first.stdout.readline()
  if not line:raise RuntimeError(first.stderr.read())
  if line.strip()=="locked":break
 second=subprocess.run(psql,input=auth+"\n"+query+"\n",capture_output=True,text=True,timeout=5)
 assert second.returncode!=0 and "PT409" in second.stderr,second.stderr
 first.stdin.write("COMMIT;\n\\q\n");first.stdin.flush()
 assert first.wait(timeout=5)==0,first.stderr.read()
 result=subprocess.check_output(psql+["-c",f"SELECT count(*) FROM public.turma_disciplinas_professores WHERE escola_id='{s}' AND turma_id='{t}' AND professor_id='{p}'"],text=True).strip()
 assert result=="1",result
 print("PASS two independent assignment writers: immediate PT409, one committed pair")
finally:
 if first.poll() is None:first.kill()
