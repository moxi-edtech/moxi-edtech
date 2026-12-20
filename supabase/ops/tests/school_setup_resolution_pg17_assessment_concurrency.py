"""Verify the API's exact compare-and-set predicate with two PostgreSQL sessions."""
import subprocess
import time

def ident(n):
    return "61800000-0000-4000-8000-" + str(n).zfill(12)

s,y,p,t,td,e,actor=(ident(i) for i in range(1,8))
psql=["psql","-XAt","-v","ON_ERROR_STOP=1"]
auth=f"""SET ROLE authenticated;
SELECT set_config('fixture.tenant','{s}',false),set_config('fixture.actor','{actor}',false),
set_config('fixture.role','admin_escola',false),set_config('fixture.live','true',false);"""
fixture=f"""
INSERT INTO public.escolas VALUES('{s}','activa',true,false,true,'{{}}');
INSERT INTO public.anos_letivos(id,escola_id,ano,ativo,data_inicio,data_fim)
VALUES('{y}','{s}',2025,true,current_date-20,current_date+20);
INSERT INTO public.periodos_letivos(id,escola_id,ano_letivo_id,data_inicio,data_fim,peso,tipo,numero)
VALUES('{p}','{s}','{y}',current_date-20,current_date+20,100,'TRIMESTRE',1);
INSERT INTO public.turmas(id,escola_id,ano_letivo,session_id,ano_letivo_id,nome,status_fecho,status_validacao)
VALUES('{t}','{s}',2025,'{y}','{y}','Concurrency fixture','ABERTO','ativo');
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id) VALUES('{td}','{s}','{t}');
{auth}
INSERT INTO public.calendario_avaliacoes(id,escola_id,ano_letivo_id,periodo_letivo_id,turma_id,turma_disciplina_id,tipo,data,inicio,fim,estado)
VALUES('{e}','{s}','{y}','{p}','{t}','{td}','Teste',current_date-2,'08:00','09:00','publicado');
"""
subprocess.run(psql,input=fixture,text=True,check=True,capture_output=True)
expected=subprocess.check_output(psql+["-c",f"SELECT updated_at FROM public.calendario_avaliacoes WHERE id='{e}'"],text=True).strip()
update=f"""UPDATE public.calendario_avaliacoes SET realizacao_confirmada_em=now(),realizacao_confirmada_por=NULL,realizacao_revisao_motivo=NULL
WHERE id='{e}' AND escola_id='{s}' AND ano_letivo_id='{y}' AND estado='publicado'
AND updated_at='{expected}'::timestamptz AND realizacao_confirmada_em IS NULL RETURNING id;"""
first=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    first.stdin.write(auth+"\nBEGIN;\n"+update+"\nSELECT 'first_locked';\n")
    first.stdin.flush()
    while True:
        line=first.stdout.readline()
        if not line:
            raise RuntimeError(first.stderr.read())
        if line.strip()=="first_locked":
            break
    second=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        second.stdin.write(auth+"\n"+update+"\n")
        second.stdin.close()
        time.sleep(.2)
        assert second.poll() is None,"Second writer did not contend"
        first.stdin.write("COMMIT;\n\\q\n")
        first.stdin.flush()
        assert first.wait(timeout=10)==0
        assert second.wait(timeout=10)==0,second.stderr.read()
        assert "UPDATE 0" in second.stdout.read(),"A stale confirmation mutated the event"
    finally:
        if second.poll() is None:
            second.kill()
finally:
    if first.poll() is None:
        first.kill()
result=subprocess.check_output(psql+["-c",f"""SELECT count(*) FROM public.calendario_avaliacoes_auditoria
WHERE escola_id='{s}' AND avaliacao_id='{e}' AND acao='REALIZACAO_CONFIRMADA'"""],text=True).strip()
assert result=="1",result
print("concurrent_assessment_realization_passed")
