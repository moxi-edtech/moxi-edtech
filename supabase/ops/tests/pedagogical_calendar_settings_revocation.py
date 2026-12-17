"""Disposable PG17 only: committed membership revocation while the writer waits."""
import json, subprocess, sys, time
args=sys.argv[1:]
assert "-h" in args and args[args.index("-h")+1].startswith("/tmp/klasse-calendar-settings.")
def sql(text):
 return subprocess.check_output(args+["-c",text],text=True).strip()
school="00000000-0000-4000-8000-000000000001"
actor="00000000-0000-4000-8000-000000000011"
sql(f"INSERT INTO public.escola_user_polos VALUES('{school}','{actor}',public.aid(202)) ON CONFLICT DO NOTHING")
for mode,actor,member_role in (("deadline",actor,"diretor_pedagogico"),("event",actor,"diretor_pedagogico"),("event","00000000-0000-4000-8000-000000000012","admin")):
 claims=json.dumps({"sub":actor,"app_metadata":{"escola_id":school}})
 restore=f"INSERT INTO public.escola_users VALUES('{school}','{actor}','{member_role}') ON CONFLICT DO NOTHING"
 sql(restore)
 locker=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
 worker=None
 try:
  locker.stdin.write(f"BEGIN; SELECT 1 FROM public.escolas WHERE id='{school}' FOR UPDATE; SELECT 'LOCK_READY';\n")
  locker.stdin.flush()
  assert locker.stdout.readline().strip()=="1"
  assert locker.stdout.readline().strip()=="LOCK_READY"
  if mode=="deadline":
   call="""SELECT public.upsert_bulk_periodos_letivos(public.aid(1),
    (SELECT jsonb_build_array(jsonb_build_object('id',id,'ano_letivo_id',ano_letivo_id,
     'offering_id',offering_id,'tipo',tipo,'numero',numero,'data_inicio',data_inicio,'data_fim',data_fim,'peso',peso,
     'expected_updated_at',updated_at,'trava_notas_em','2026-12-21T12:00:00Z','motivo','Concurrent revocation test'))
     FROM public.periodos_letivos WHERE id=public.aid(401)));"""
  else:
   call="""SELECT public.klasse_save_school_calendar_event_v1(public.aid(1),public.aid(101),'create',
    jsonb_build_object('id',public.aid(504),'nome','Must never persist','tipo','EVENTO_ESCOLA',
     'data_inicio','2026-10-11','data_fim','2026-10-11'),'Concurrent revocation test');"""
  command=f"SET application_name='calendar-revocation-{mode}'; SET request.jwt.claims='{claims}'; SET ROLE authenticated; "+call
  worker=subprocess.Popen(args+["-c",command],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  for attempt in range(200):
   if sql(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='calendar-revocation-{mode}' AND wait_event_type='Lock'")=="1":
    break
   assert worker.poll() is None,"writer failed before waiting for the canonical school lock"
   time.sleep(.05)
  else: raise AssertionError("writer did not wait for lock")
  sql(f"DELETE FROM public.escola_users WHERE escola_id='{school}' AND user_id='{actor}'")
  locker.stdin.write("COMMIT;\n")
  locker.stdin.flush()
  out,err=worker.communicate(timeout=20)
  assert worker.returncode!=0 and "FORBIDDEN" in err,(mode,out,err)
 finally:
  if worker and worker.poll() is None:worker.terminate();worker.communicate(timeout=10)
  if locker.poll() is None:
   locker.stdin.write("ROLLBACK;\n\\q\n");locker.stdin.flush();locker.communicate(timeout=10)
  sql(restore)
assert sql("SELECT count(*) FROM public.calendario_eventos WHERE id=public.aid(504)")=="0"
assert sql("SELECT trava_notas_em='2026-12-20T12:00:00Z'::timestamptz FROM public.periodos_letivos WHERE id=public.aid(401)")=="t"
print("PASS committed membership revocation during canonical school lock: pedagogical deadline/event and legacy administrator deny without mutation")
