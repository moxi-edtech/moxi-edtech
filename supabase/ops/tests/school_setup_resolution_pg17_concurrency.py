"""Two real psql sessions contend on the same version; no external dependencies."""
import json, subprocess, time

school="10000000-0000-4000-8000-000000000001"
period="10000000-0000-4000-8000-000000000005"
auth=f"""SET ROLE authenticated;
SELECT set_config('fixture.tenant','{school}',false),
set_config('fixture.actor','10000000-0000-4000-8000-000000000006',false),
set_config('fixture.role','admin',false),set_config('fixture.live','true',false);"""
def query(deadline):
    data=[dict(id=period,ano_letivo_id="10000000-0000-4000-8000-000000000002",
               offering_id=None,tipo="TRIMESTRE",numero=2,data_inicio="2025-09-01",
               data_fim="2025-12-20",peso=100,expected_updated_at=None,
               trava_notas_em=deadline,motivo="Teste de concorrência")]
    return f"SELECT public.upsert_bulk_periodos_letivos('{school}', '{json.dumps(data,ensure_ascii=True)}'::jsonb);"
psql=["psql","-XAt","-v","ON_ERROR_STOP=1"]
first=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
try:
    first.stdin.write(auth+"\nBEGIN;\n"+query("2025-12-27T00:00:00Z")+"\nSELECT 'first_locked';\n")
    first.stdin.flush()
    while True:
        line=first.stdout.readline()
        if not line: raise RuntimeError(first.stderr.read())
        if line.strip()=="first_locked": break
    second=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    try:
        second.stdin.write(auth+"\n"+query("2025-12-28T00:00:00Z")+"\n")
        second.stdin.close()
        time.sleep(.2)
        assert second.poll() is None, "second writer did not wait"
        first.stdin.write("COMMIT;\n\\q\n");first.stdin.flush()
        assert first.wait(timeout=10)==0
        assert second.wait(timeout=10)!=0
        assert "ACADEMIC_DEADLINE_CONFLICT" in second.stderr.read()
    finally:
        if second.poll() is None: second.kill()
finally:
    if first.poll() is None: first.kill()
result=subprocess.check_output(psql+["-c",f"SELECT (trava_notas_em='2025-12-27T00:00:00Z'::timestamptz)::text FROM public.periodos_letivos WHERE id='{period}'"],text=True).strip()
assert result=="true",result
print("concurrent_deadline_writer_passed")
