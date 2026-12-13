"""Release the existing production Workers only, preserving server-side secrets."""
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

APPS = {
    "auth": ("klasse-auth", ["auth.klasse.ao"]),
    "web": ("klasse-app", ["app.klasse.ao"]),
    "landing": ("klasse-landing", ["klasse.ao", "www.klasse.ao"]),
}
BUILD_TARGETS = {**APPS, "formacao": ("klasse-formacao", ["formacao.klasse.ao"])}
REQUIRED_BINDINGS = {
    "auth": {"SUPABASE_URL", "SUPABASE_ANON_KEY", "AUTH_ADMIN_JOB_TOKEN", "KLASSE_SESSION_HANDOFF_SECRET", "KLASSE_CONTEXT_COOKIE_SECRET"},
    "web": {"SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "KLASSE_SESSION_HANDOFF_SECRET", "KLASSE_CONTEXT_COOKIE_SECRET"},
    "landing": {"SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"},
}
PLACEMENT_WORKERS = {"klasse-app", "klasse-auth"}
PLACEMENT_REGION = "aws:eu-north-1"
INSTITUTIONAL_FLAGS = {"NEXT_PUBLIC_KLASSE_INSTITUTIONAL_STAFF", "KLASSE_INSTITUTIONAL_PORTAL"}
ACCOUNT = "0af60d45b087ac9bda2bcbc3485d9ebf"
PROJECT = "wjtifcpxxxotsbmvbgoq.supabase.co"
ROOT = Path(__file__).resolve().parents[2]

# Code-only releases are allowed; infrastructure expansion requires a separate,
# explicitly approved change. Only the two approved non-resource flags on Web are allowed.
def is_target_placement(placement):
    return placement in ({"region": PLACEMENT_REGION},
                         {"mode": "targeted", "region": PLACEMENT_REGION},
                         {"mode": "targeted", "target": [{"region": PLACEMENT_REGION}]})


def check_cost_policy(cfg):
    allowed = {"assets", "compatibilityDate", "compatibilityFlags", "domains", "env",
               "limits", "manifest", "name", "observability", "previewUrls", "workersDev", "placement"}
    permitted = {"ASSETS"} | (INSTITUTIONAL_FLAGS if cfg.get("name") == "klasse-app" else set())
    if set(cfg) - allowed or set(cfg.get("env", {})) - permitted:
        raise RuntimeError("Unapproved Cloudflare infrastructure configuration")
    if "placement" in cfg and (cfg.get("name") not in PLACEMENT_WORKERS or not is_target_placement(cfg["placement"])):
        raise RuntimeError("Unapproved Worker placement")
    if cfg.get("name") == "klasse-app":
        for name in INSTITUTIONAL_FLAGS:
            binding = cfg.get("env", {}).get(name)
            # cf prebuilt metadata may encode a literal or a text binding;
            # neither resource bindings nor arbitrary values are allowed.
            if binding != "true" and binding not in (
                {"type":"text","value":"true"}, {"type":"text","text":"true"},
                {"type":"plain_text","text":"true"}, {"type":"plain_text","value":"true"},
            ):
                raise RuntimeError("Invalid institutional runtime flag: " + name)
    if cfg.get("limits", {}).get("cpuMs", 1000) > 1000 or cfg.get("limits", {}).get("subrequests", 100) > 100:
        raise RuntimeError("Unapproved Worker resource limit increase")

def check(app):
    worker, domains = BUILD_TARGETS[app]
    output = ROOT / "apps" / app / ".cloudflare/output/v1/workers/default"
    cfg = json.loads((output / "worker.config.json").read_text())
    check_cost_policy(cfg)
    if worker in PLACEMENT_WORKERS and not is_target_placement(cfg.get("placement")):
        raise RuntimeError("Missing required regional placement: " + worker)
    if (cfg["name"] != worker or sorted(cfg.get("domains", [])) != sorted(domains)
        or cfg.get("workersDev") is not False or cfg.get("previewUrls") is not False
        or "nodejs_compat" not in cfg.get("compatibilityFlags", [])):
        raise RuntimeError("Unexpected build target: " + app)
    if app in {"web", "formacao"} and any((output / "bundle").rglob("*.map")):
        raise RuntimeError("Production source maps exceed the upload budget")
    print("Build target verified:", worker, flush=True)

def api(path, body=None):
    url = "https://api.cloudflare.com/client/v4/accounts/" + ACCOUNT + path
    request = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"], "Content-Type": "application/json"},
        method="GET" if body is None else "POST")
    with urllib.request.urlopen(request, timeout=30) as response:
        result = json.load(response)
    if not result.get("success"):
        raise RuntimeError("Cloudflare rejected " + path)
    return result["result"]

def get_deployment(worker):
    data = api("/workers/scripts/" + worker + "/deployments")
    deployment = data["deployments"][0]
    versions = deployment["versions"]
    if len(versions) != 1 or versions[0]["percentage"] != 100:
        raise RuntimeError("Refusing to overwrite split traffic for " + worker)
    return deployment

def get_versions(worker):
    return get_deployment(worker)["versions"]

ACTIVATION_ATTEMPTS = 12
ACTIVATION_DELAY = 5

def wait_for_deployment(worker, expected, previous, deployment_id=None):
    """Wait for the exact version (and rollback deployment ID), never a third version."""
    for attempt in range(ACTIVATION_ATTEMPTS):
        deployment = get_deployment(worker)
        versions = deployment["versions"]
        if versions == expected and (deployment_id is None or deployment["id"] == deployment_id):
            return
        if versions != previous and versions != expected:
            raise RuntimeError("Unexpected active version; refusing to overwrite: " + worker)
        if attempt + 1 < ACTIVATION_ATTEMPTS:
            time.sleep(ACTIVATION_DELAY)
    raise RuntimeError("Timed out verifying exact deployment: " + worker)

def deployed_version(output):
    # The pinned cf CLI emits the exact version it activated.
    plain = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", output)
    matches = re.findall(r"Current Version ID:\s*([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})\b", plain)
    if len(set(matches)) != 1:
        return None
    return [{"version_id": matches[0].lower(), "percentage": 100}]

def rollback_worker(worker, previous, attempted, sha):
    active = get_deployment(worker)
    versions = active["versions"]
    release_message = active.get("annotations", {}).get("workers/message")
    if versions != previous and versions != attempted and release_message != "GitHub main " + sha:
        raise RuntimeError("Unrelated deployment; refusing rollback: " + worker)
    # Always explicitly restore the known baseline for a touched worker.
    # A read of the old version immediately after a deploy can be stale.
    # Verify the ID of this restoration, not merely the previous version ID.
    rollback = api("/workers/scripts/"+worker+"/deployments", {
        "strategy":"percentage", "versions":previous,
        "annotations":{"workers/message":"Rollback failed GitHub release "+sha},
    })
    rollback_id = rollback.get("id")
    if not rollback_id:
        raise RuntimeError("Rollback deployment ID not returned: " + worker)
    wait_for_deployment(worker, previous, attempted or versions, deployment_id=rollback_id)


def verify_bindings(app, version, previous=None, require_flags=False):
    """Read exact immutable version metadata, not eventually consistent script settings."""
    worker, _ = APPS[app]
    required = REQUIRED_BINDINGS[app] | (previous or set())
    for attempt in range(ACTIVATION_ATTEMPTS):
        result = api("/workers/scripts/" + worker + "/versions/" + version)
        if result.get("id") != version:
            raise RuntimeError("Unexpected Worker version metadata: " + worker)
        bindings = result.get("resources", {}).get("bindings", [])
        actual = {b["name"] for b in bindings if b.get("type") == "secret_text"}
        if app == "auth" and "SUPABASE_SERVICE_ROLE_KEY" in {b["name"] for b in bindings}:
            raise RuntimeError("Privileged key must not be present on Auth")
        flags_ok = not require_flags or all(
            any(b.get("name") == name and b.get("type") == "plain_text" and b.get("text") == "true"
                for b in bindings) for name in INSTITUTIONAL_FLAGS
        )
        if required <= actual and flags_ok:
            return actual
        if attempt + 1 < ACTIVATION_ATTEMPTS:
            time.sleep(ACTIVATION_DELAY)
    raise RuntimeError("Required encrypted bindings or approved flags missing on " + worker)


def verify_placement(worker):
    if worker not in PLACEMENT_WORKERS:
        return
    for attempt in range(ACTIVATION_ATTEMPTS):
        settings = api("/workers/scripts/" + worker + "/settings")
        if is_target_placement(settings.get("placement")):
            return
        if attempt + 1 < ACTIVATION_ATTEMPTS:
            time.sleep(ACTIVATION_DELAY)
    raise RuntimeError("Regional placement not confirmed: " + worker)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def probe(url):
    opener = urllib.request.build_opener(NoRedirect())
    try:
        response = opener.open(urllib.request.Request(url, headers={"Cache-Control":"no-cache","User-Agent":"KLASSE-release-smoke/1"}), timeout=20)
    except urllib.error.HTTPError as response:
        with response:
            return response.code, response.headers, response.read(65536)
    with response:
        return response.status, response.headers, response.read(65536)

def smoke(app):
    if app == "auth":
        code, headers, body = probe("https://auth.klasse.ao/login")
        if code != 200 or b"KLASSE" not in body or "no-store" not in headers.get("Cache-Control",""):
            raise RuntimeError("Auth login smoke failed")
        code, headers, _ = probe("https://auth.klasse.ao/select-context")
        location = urlsplit(headers.get("Location", ""))
        if (code not in (302,303,307,308) or location.path != "/login"
            or location.netloc not in ("", "auth.klasse.ao")
            or location.scheme not in ("", "https")):
            raise RuntimeError("Anonymous context guard failed")
    elif app == "web":
        code, _, body = probe("https://app.klasse.ao/api/health")
        health = json.loads(body)
        if (code != 200 or not health.get("ok") or not health.get("auth",{}).get("ok")
            or not health.get("env",{}).get("hasServiceKey") or health.get("supabase",{}).get("host") != PROJECT):
            raise RuntimeError("Production upstream health failed")
        for path in ("/api/super-admin/escolas/list","/api/super-admin/escolas","/api/super-admin/infra/usage"):
            if probe("https://app.klasse.ao"+path)[0] not in (401,403):
                raise RuntimeError("Anonymous admin API guard failed: "+path)
        code, headers, _ = probe("https://app.klasse.ao/")
        location = urlsplit(headers.get("Location", ""))
        if (code not in (302,303,307,308) or location.scheme != "https"
            or location.netloc != "auth.klasse.ao" or location.path != "/login"):
            raise RuntimeError("App login redirect failed")
    else:
        if probe("https://klasse.ao/")[0] != 200:
            raise RuntimeError("Landing unavailable")
        code, headers, _ = probe("https://www.klasse.ao/")
        if code not in (301,308) or headers.get("Location") != "https://klasse.ao/":
            raise RuntimeError("Canonical domain redirect failed")
        code, headers, _ = probe("https://klasse.ao/admissoes/test")
        if code not in (302,307) or headers.get("Location") != "https://app.klasse.ao/admissoes/test":
            raise RuntimeError("Legacy admissions redirect failed")
    print("Smoke passed:", app, flush=True)

def current_main():
    request = urllib.request.Request(
        "https://api.github.com/repos/moxi-edtech/moxi-edtech/git/ref/heads/main",
        headers={"Authorization":"Bearer "+os.environ["GH_TOKEN"],"Accept":"application/vnd.github+json","User-Agent":"KLASSE-release"})
    with urllib.request.urlopen(request,timeout=15) as response:
        return json.load(response)["object"]["sha"]

def deploy():
    if (os.environ.get("GITHUB_REF") != "refs/heads/main"
        or os.environ.get("GITHUB_REPOSITORY") != "moxi-edtech/moxi-edtech"
        or os.environ.get("GITHUB_EVENT_NAME") not in {"push","workflow_dispatch"}
        or os.environ.get("CLOUDFLARE_ACCOUNT_ID") != ACCOUNT
        or not os.environ.get("CLOUDFLARE_API_TOKEN")):
        raise RuntimeError("Production release context not authorized")
    for app in APPS:
        check(app)
    sha = os.environ["GITHUB_SHA"]
    if current_main() != sha:
        print("Superseded main commit; no deploy")
        return
    domains = api("/workers/domains")
    previous = {}
    previous_bindings = {}
    for app, (worker, hostnames) in APPS.items():
        for hostname in hostnames:
            if not any(d.get("hostname")==hostname and d.get("service")==worker and d.get("enabled") and not d.get("previews_enabled") for d in domains):
                raise RuntimeError("Domain ownership changed: "+hostname)
        previous[worker] = get_versions(worker)
        previous_bindings[app] = verify_bindings(app, previous[worker][0]["version_id"])
    touched = []
    attempted = {}
    try:
        for app, (worker, _) in APPS.items():
            # Pinned cf CLI retains secret_text bindings on code-only upload.
            if get_versions(worker) != previous[worker]:
                raise RuntimeError("Active version changed before deploy: "+worker)
            touched.append(worker)
            result = subprocess.run(["pnpm","-C","apps/"+app,"exec","cf","deploy","--prebuilt","--no-provision","--message","GitHub main "+sha], cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=False)
            print(result.stdout, flush=True)
            attempted[worker] = deployed_version(result.stdout)
            result.check_returncode()
            if not attempted[worker] or attempted[worker] == previous[worker]:
                raise RuntimeError("No distinct CLI version ID: "+worker)
            wait_for_deployment(worker, attempted[worker], previous[worker])
            verify_bindings(app, attempted[worker][0]["version_id"], previous_bindings[app], require_flags=(app == "web"))
            verify_placement(worker)
            if get_versions(worker) != attempted[worker]:
                raise RuntimeError("Active version changed after binding verification: "+worker)
            for attempt in range(4):
                try:
                    smoke(app)
                    break
                except Exception:
                    if attempt == 3:
                        raise
                    time.sleep(5)
        for app, (worker, _) in APPS.items():
            if get_versions(worker) != attempted[worker]:
                raise RuntimeError("Active version changed before final smoke: "+worker)
            smoke(app)
    except Exception:
        for worker in reversed(touched):
            try:
                rollback_worker(worker, previous[worker], attempted.get(worker), sha)
                print("Previous release restored:",worker,flush=True)
            except Exception as rollback_error:
                print("ROLLBACK FAILED:",worker,type(rollback_error).__name__,str(rollback_error),file=sys.stderr,flush=True)
        raise

if __name__ == "__main__":
    if len(sys.argv)==3 and sys.argv[1]=="check":
        check(sys.argv[2])
    elif sys.argv[1:] == ["deploy"]:
        deploy()
    elif len(sys.argv)==3 and sys.argv[1]=="smoke":
        smoke(sys.argv[2])
    else:
        raise SystemExit("Usage: cloudflare_release.py check|smoke APP or deploy")
