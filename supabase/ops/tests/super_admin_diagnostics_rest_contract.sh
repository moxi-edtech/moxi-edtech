#!/bin/bash
set -euo pipefail
# Requires only Docker, PostgreSQL client and Python 3; all credentials are synthetic.
cd "$(dirname "$0")/../../.."
suffix="$$-$RANDOM"
net="klasse-sa-fixture-$suffix"
db="klasse-sa-fixture-db-$suffix"
api="klasse-sa-fixture-rest-$suffix"
cleanup() { docker rm -f "$api" "$db" >/dev/null 2>&1 || true; docker network rm "$net" >/dev/null 2>&1 || true; }
docker network create "$net" >/dev/null
trap cleanup EXIT
docker run -d --name "$db" --network "$net" -p 127.0.0.1::5432 -e POSTGRES_PASSWORD=fixture -e POSTGRES_DB=sa_contract_fixture postgres:17 >/dev/null
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS
export PGHOST=127.0.0.1 PGPORT=$(docker port "$db" 5432/tcp | sed 's/.*://') PGUSER=postgres PGPASSWORD=fixture PGDATABASE=sa_contract_fixture PGCONNECT_TIMEOUT=2
ready=0
for i in $(seq 1 30); do
  if psql -XAt -v ON_ERROR_STOP=1 -c "SELECT 1" >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then docker logs "$db"; exit 1; fi
python3 supabase/ops/tests/super_admin_diagnostics_contract.py
psql -X -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD 'fixture';
GRANT anon, authenticated, service_role TO authenticator;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
SQL
secret='klasse-local-fixture-only-not-production-secret-20261128'
# ECR may reject anonymous CI pulls with "Data limit exceeded". Keep the
# same pinned PostgREST release; use its official upstream image as fallback.
# Neither registry failing is considered a successful security test.
postgrest_image=public.ecr.aws/supabase/postgrest:v14.3
if ! docker pull "$postgrest_image"; then
  postgrest_image=postgrest/postgrest:v14.3
  docker pull "$postgrest_image"
fi
docker run --pull=never -d --name "$api" --network "$net" -p 127.0.0.1::3000 -e PGRST_DB_URI="postgres://authenticator:fixture@$db:5432/sa_contract_fixture" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$secret" "$postgrest_image" >/dev/null
export REST_PORT=$(docker port "$api" 3000/tcp | sed 's/.*://') FIXTURE_JWT_SECRET="$secret"
python3 - <<'PY'
import base64, hashlib, hmac, json, os, time
from urllib import request,error
base="http://127.0.0.1:"+os.environ["REST_PORT"]
def enc(x):return base64.urlsafe_b64encode(x).rstrip(b"=")
def token(role,meta=None):
    claims={"role":role,"sub":"00000000-0000-4000-8000-000000000001","exp":int(time.time())+300,"user_metadata":{"role":meta}}
    raw=enc(b'{"alg":"HS256","typ":"JWT"}')+b'.'+enc(json.dumps(claims).encode())
    return (raw+b'.'+enc(hmac.new(os.environ["FIXTURE_JWT_SECRET"].encode(),raw,hashlib.sha256).digest())).decode()
def call(name,body,role,meta=None):
    req=request.Request(base+"/rpc/"+name,data=json.dumps(body).encode(),headers={"Authorization":"Bearer "+token(role,meta),"Content-Type":"application/json"})
    try:
        with request.urlopen(req,timeout=5) as res:return res.status,json.loads(res.read())
    except error.HTTPError as e:return e.code,e.read().decode()
for _ in range(30):
    try:
        code,_=call("get_outbox_status_summary",{},"service_role")
        if code==200:break
    except OSError:pass
    time.sleep(1)
else:raise SystemExit("PostgREST not ready")
for name,body in [("get_outbox_status_summary",{}),("get_recent_cron_runs",{"p_limit":1})]:
    code,res=call(name,body,"service_role")
    assert code==200 and len(res)==(2 if name=="get_outbox_status_summary" else 1),(name,code,res)
    for role,meta in [("anon",None)]+[("authenticated",r) for r in ["authenticated","secretaria","admin_financeiro","professor","aluno","super_admin"]]:
        code,_=call(name,body,role,meta)
        assert code in {401,403,404},(name,role,meta,code)
    print("PASS HTTP",name,"service_role + 7 denied identities")
PY
