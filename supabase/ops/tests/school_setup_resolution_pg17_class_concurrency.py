"""Two actual database connections; the second must not replace the first draft."""
import subprocess, time
psql=["psql","-XAt","-v","ON_ERROR_STOP=1"]
s="00000000-0000-4000-8000-000000000001"
c="00000000-0000-4000-8000-000000000011"
y="00000000-0000-4000-8000-000000000031"
k="00000000-0000-4000-8000-000000000024"
subprocess.run(psql+["-c","UPDATE public.curriculum_preset_subjects SET weekly_hours=4 WHERE grade_level='13ª Classe'"],check=True,stdout=subprocess.DEVNULL)
auth=f"""SET ROLE authenticated;
SELECT set_config('request.jwt.claims','{{"sub":"00000000-0000-4000-8000-000000000051","escola_id":"{s}"}}',false);
SELECT set_config('fixture.live','true',false);"""
query=f"SELECT public.curriculo_install_contextual_class('{s}','{c}','{k}','{y}','esg_puniv_cej','concurrent');"
first=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
second=None
try:
    first.stdin.write(auth+"\nBEGIN;\n"+query+"\nSELECT 'first_locked';\n");first.stdin.flush()
    while True:
        line=first.stdout.readline()
        if not line: raise RuntimeError(first.stderr.read())
        if line.strip()=="first_locked": break
    second=subprocess.Popen(psql,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    second.stdin.write(auth+"\n"+query+"\n");second.stdin.close()
    time.sleep(.2)
    assert second.poll() is None,"second call failed to serialize"
    first.stdin.write("COMMIT;\n\\q\n");first.stdin.flush()
    assert first.wait(timeout=10)==0
    assert second.wait(timeout=10)!=0
    assert "CURRICULO_CONTEXT_BASE_EXISTENTE" in second.stderr.read()
finally:
    if first.poll() is None: first.kill()
    if second is not None and second.poll() is None: second.kill()
result=subprocess.check_output(psql+["-c",f"SELECT count(*) FROM public.curso_curriculos WHERE classe_id='{k}' AND status='draft'"],text=True).strip()
assert result=="1",result
print("concurrent_contextual_class_install_passed")
