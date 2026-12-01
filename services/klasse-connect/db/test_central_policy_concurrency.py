"""Independent PostgreSQL sessions on the disposable Connect CI fixture only.

Assert actual lock waits, not merely concurrent scheduling. No physical SMS.
"""
import json
from uuid import uuid4
import test_school_provisioning_concurrency as race

race.DB = ["psql","-X","-qAt","-h","localhost","-U","postgres","-d","connect_test","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"]
run, blocked = race.run, race.blocked
A = "23000000-0000-4000-8000-000000000001"
ADMIN = "20000000-0000-4000-8000-000000000001"
S = "13000000-0000-4000-8000-000000000001"
B = "13000000-0000-4000-8000-000000000002"
EVENT = "tuition.due_3d"
OFF = dict(test=False, manual=False, finance=False, automation=False)
ON = dict(OFF, automation=True)

def service(q):
    return run("SET ROLE service_role; " + q)

def change(s, old, new):
    school = "NULL" if s is None else f"'{s}'"
    return f"SELECT public.klasse_connect_central_policy('{A}',{school},'event','{EVENT}','{json.dumps(dict(enabled=old))}','{json.dumps(dict(enabled=new))}');"

def effective(s):
    return run(f"SELECT enabled||':'||inherited FROM klasse_connect_private.sms_event_preferences WHERE escola_id='{s}' AND event_key='{EVENT}';")

def setup(s):
    code = run(f"SET ROLE authenticated; SET request.jwt.claim.sub='{ADMIN}'; SELECT public.klasse_connect_manage('{s}','issue_setup','Fixture')->>'pairing_code';")
    assert len(code) == 64
    return code

def seed_job(s, token, fingerprint, suffix):
    student, enrollment, source = (str(uuid4()) for _ in range(3))
    # The real worker drains all captured business signals before leasing.
    # Restrict this synthetic tenant to the event under test using the actual
    # central policy RPC; inserting a matrícula otherwise queues another SMS.
    policy = json.loads(service(f"SELECT public.klasse_connect_central_policy('{A}','{s}');"))
    for event in policy["events"]:
        if event["key"] != EVENT and event["implemented"] and event["enabled"]:
            service(f"SELECT public.klasse_connect_central_policy('{A}','{s}','event','{event['key']}','{json.dumps(dict(enabled=event['override']))}','{{\"enabled\":false}}');")
    assert run(f"SELECT count(*) FROM klasse_connect_private.sms_outbox WHERE escola_id='{s}' AND state IN ('queued','leased','sending');") == "0"
    service(f"SELECT public.klasse_connect_school_provisioning('{s}','{A}','{json.dumps(OFF)}','{json.dumps(ON)}');")
    run(f"""
    INSERT INTO public.alunos(id,escola_id,telefone_responsavel) VALUES ('{student}','{s}','92700000{suffix}');
    INSERT INTO public.matriculas(id,escola_id,aluno_id,status,ativo,ano_letivo) VALUES ('{enrollment}','{s}','{student}','ativo',true,2026);
    INSERT INTO public.school_operating_profiles(school_id,status,finance_model,effective_from) VALUES ('{s}','active','tuition',current_date-1);
    INSERT INTO public.mensalidades(id,escola_id,aluno_id,ano_letivo,status,data_vencimento,valor_previsto,valor_pago_total)
    VALUES ('{source}','{s}','{student}','2026','pendente',(now() AT TIME ZONE 'Africa/Luanda')::date+3,100,0);
    """)
    assert service(f"SELECT public.klasse_sms_record_consent('{s}','{student}',gen_random_uuid(),now()+interval '1 day',false);") == "t"
    result = json.loads(service(f"SELECT public.klasse_sms_automation_enqueue('{s}','{EVENT}',ARRAY['{source}'::uuid]);"))
    assert result["queued"] == 1, result
    job = run(f"SELECT id FROM klasse_connect_private.sms_outbox WHERE escola_id='{s}' AND automation_source='{source}';")
    assert run(f"SELECT klasse_connect_private.automation_still_valid('{s}','{job}');") == "t"
    assert service(f"SELECT public.klasse_connect_heartbeat('{token}','ready_for_test','{fingerprint}');") == "t"
    claim = json.loads(service(f"SELECT public.klasse_sms_worker('{token}','claim');"))
    assert claim["job"] and claim["job"]["id"] == job, (claim, run(f"SELECT id||':'||coalesce(automation_event,origin_kind)||':'||state FROM klasse_connect_private.sms_outbox WHERE escola_id='{s}' ORDER BY created_at;"))
    return job, claim["job"]["lease"]

def start(token, job, lease):
    return f"SELECT public.klasse_sms_worker('{token}','start','{job}','{lease}');"

def main():
    run(f"INSERT INTO public.escola_users(escola_id,user_id,tenant_type,papel,role) VALUES ('{B}','{ADMIN}','k12','admin',NULL);")
    # Both ordering cases use the actual pairing RPC, not a fabricated binding.
    code = setup(S)
    _, paired = blocked(change(None, True, False), race.pair(code, "1"*64, "3"*64))
    assert paired == "t" and effective(S) == "false:true", paired
    code = setup(B)
    blocked(race.pair(code, "2"*64, "4"*64), change(None, False, True))
    assert effective(S) == effective(B) == "true:true"
    # Competing stale writes must not overwrite the winning exception.
    blocked(change(S, None, False), change(S, None, True), "40001")
    assert effective(S) == "false:false" and effective(B) == "true:true"
    service(change(S, False, None))
    assert effective(S) == "true:true"
    # Global disable wins before START. The real leased job must become terminal.
    job, lease = seed_job(S, "1"*64, "3"*64, 1)
    _, result = blocked(change(None, True, False), start("1"*64, job, lease))
    assert json.loads(result) == {"ok":False,"code":"conflict"}, result
    assert run(f"SELECT state||':'||failure_reason FROM klasse_connect_private.sms_outbox WHERE id='{job}';") == "not_sent:business_invalidated"
    # Re-enable globally, then a valid START wins before a school exception.
    # Do not mutate an already-authorized physical submission or replay it.
    service(change(None, False, True))
    job, lease = seed_job(B, "2"*64, "4"*64, 2)
    first, _ = blocked(start("2"*64, job, lease), change(B, None, False))
    result = json.loads(first[-1])
    assert result["ok"] is True and result["job"]["id"] == job, result
    assert run(f"SELECT state FROM klasse_connect_private.sms_outbox WHERE id='{job}';") == "sending"
    assert json.loads(service(start("2"*64, job, lease))) == {"ok":False,"code":"conflict"}
    assert effective(S) == "true:true" and effective(B) == "false:false"
    print("PASS: actual lock waits, both pairing orders, stale write, global disable before START, START before school exception, no replay, tenant isolation.")

if __name__ == "__main__":
    main()
