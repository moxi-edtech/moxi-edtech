"""Two independent transactions must not create duplicate initial minutes."""
import subprocess
import time

def ident(n):
    return "61900000-0000-4000-8000-"+str(n).zfill(12)

s,y,t,p,actor=(ident(i) for i in range(1,6))
psql=["psql","-XAt","-v","ON_ERROR_STOP=1"]
auth=f"""SET ROLE authenticated;
SELECT set_config('fixture.tenant','{s}',false),set_config('fixture.actor','{actor}',false),set_config('fixture.live','true',false);"""
subprocess.run(psql,input=f"""
INSERT INTO public.escolas VALUES('{s}','activa',true,false,true,'{{}}');
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim) VALUES('{y}','{s}',2025,true,current_date-20,current_date+20);
INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,data_inicio,data_fim,peso,tipo,numero) VALUES('{p}','{s}','{y}',current_date-20,current_date+20,100,'TRIMESTRE',1);
INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,nome,status_fecho,status_validacao) VALUES('{t}','{s}',2025,'{y}','{y}','Conselho concorrente','ABERTO','ativo');
INSERT INTO public.profiles VALUES('{actor}',NULL,'admin_escola');
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES('{s}','{actor}','admin_escola');
""",text=True,check=True,capture_output=True)
write=f"""SELECT public.school_council_minutes_v1('{s}','{y}','record','{t}','{p}',jsonb_build_object('expected_id',null,'realizada_em',current_date-1,'participantes','Docente','deliberacoes','Decisão'));"""
first=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
second=None
try:
    first.stdin.write(auth+"\nBEGIN;\n"+write+"\nSELECT 'locked';\n")
    first.stdin.flush()
    while True:
        line=first.stdout.readline()
        if not line:raise RuntimeError(first.stderr.read())
        if line.strip()=="locked":break
    second=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    second.stdin.write(auth+"\n"+write+"\n")
    second.stdin.close()
    time.sleep(.2)
    assert second.poll() is None,"Second writer did not contend"
    first.stdin.write("COMMIT;\n\\q\n");first.stdin.flush()
    assert first.wait(timeout=10)==0
    assert second.wait(timeout=10)!=0
    assert "COUNCIL_CHANGED" in second.stderr.read()
finally:
    for process in (first,second):
        if process and process.poll() is None:process.kill()
count=subprocess.check_output(psql+["-c",f"SELECT count(*) FROM klasse_private.school_council_minutes WHERE escola_id='{s}' AND turma_id='{t}' AND periodo_letivo_id='{p}'"],text=True).strip()
assert count=="1",count
print("concurrent_council_record_passed")
