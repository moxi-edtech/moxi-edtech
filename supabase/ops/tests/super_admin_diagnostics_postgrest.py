"""Run only against the disposable local Supabase started by CI."""
import json
import subprocess
import time
from urllib import request, error
from urllib.parse import urlparse

status = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
base = status["API_URL"]
assert urlparse(base).hostname in {"127.0.0.1", "localhost"}, "local API only"
anon = status["ANON_KEY"]
service = status["SERVICE_ROLE_KEY"]

def call(path, key, token, body):
    req = request.Request(base + path, data=json.dumps(body).encode(),
                          headers={"apikey": key, "Authorization": "Bearer " + token,
                                   "Content-Type": "application/json"}, method="POST")
    try:
        with request.urlopen(req, timeout=20) as response:
            return response.status, response.read()
    except error.HTTPError as exc:
        return exc.code, exc.read()

rpcs = [("get_outbox_status_summary", {}), ("get_recent_cron_runs", {"p_limit": 1})]
for name, body in rpcs:
    path = "/rest/v1/rpc/" + name
    for _ in range(20):
        code, _ = call(path, service, service, body)
        if code == 200:
            break
        time.sleep(1)
    assert code == 200, (name, "service role", code)
    code, _ = call(path, anon, anon, body)
    assert code in {401, 403, 404}, (name, "anon", code)

for i, role in enumerate(["authenticated", "secretaria", "admin_financeiro", "professor", "aluno", "super_admin"]):
    # Metadata is deliberately untrusted, not an actual database profile.
    code, raw = call("/auth/v1/signup", anon, anon, {
        "email": f"sa-rpc-fixture-{i}@example.test",
        "password": "synthetic-fixture-password-2026",
        "data": {"role": role},
    })
    assert code == 200, ("synthetic signup", role, code)
    token = json.loads(raw)["access_token"]
    for name, body in rpcs:
        code, _ = call("/rest/v1/rpc/" + name, anon, token, body)
        assert code in {401, 403, 404}, (name, role, code)
print("PostgREST RPC privilege contract passed with synthetic identities")
