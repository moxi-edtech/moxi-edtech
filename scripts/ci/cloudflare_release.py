"""Release the existing production Workers only, preserving server-side secrets."""
import json
import os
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
    "web": {"SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "KLASSE_SESSION_HANDOFF_SECRET", "KLASSE_CONTEXT_COOKIE_SECRET", "KLASSE_CURRICULAR_SELECTION_V1"},
    "landing": {"SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"},
}
ACCOUNT = "0af60d45b087ac9bda2bcbc3485d9ebf"
PROJECT = "wjtifcpxxxotsbmvbgoq.supabase.co"
ROOT = Path(__file__).resolve().parents[2]

# Code-only releases are allowed; infrastructure expansion requires a separate,
# explicitly approved change. Do not allow new bindings or provisioning.
def check_cost_policy(cfg):
    allowed = {"assets", "compatibilityDate", "compatibilityFlags", "domains", "env",
               "limits", "manifest", "name", "observability", "previewUrls", "workersDev"}
    if set(cfg) - allowed or set(cfg.get("env", {})) - {"ASSETS"}:
        raise RuntimeError("Unapproved Cloudflare infrastructure configuration")
    if cfg.get("limits", {}).get("cpuMs", 1000) > 1000 or cfg.get("limits", {}).get("subrequests", 100) > 100:
        raise RuntimeError("Unapproved Worker resource limit increase")

def check(app):
    worker, domains = BUILD_TARGETS[app]
    output = ROOT / "apps" / app / ".cloudflare/output/v1/workers/default"
    cfg = json.loads((output / "worker.config.json").read_text())
    check_cost_policy(cfg)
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

def get_versions(worker):
    data = api("/workers/scripts/" + worker + "/deployments")
    versions = data["deployments"][0]["versions"]
    if len(versions) != 1 or versions[0]["percentage"] != 100:
        raise RuntimeError("Refusing to overwrite split traffic for " + worker)
    return versions

def verify_bindings(app):
    worker, _ = APPS[app]
    bindings = api("/workers/scripts/" + worker + "/settings")["bindings"]
    actual = {b["name"] for b in bindings if b.get("type") == "secret_text"}
    if not REQUIRED_BINDINGS[app] <= actual:
        raise RuntimeError("Required encrypted bindings missing on " + worker)
    if app == "auth" and "SUPABASE_SERVICE_ROLE_KEY" in {b["name"] for b in bindings}:
        raise RuntimeError("Privileged key must not be present on Auth")
    return actual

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
            or not health.get("env",{}).get("hasServiceKey") or health.get("env",{}).get("curricularSelectionEnabled") is not True
            or health.get("supabase",{}).get("host") != PROJECT):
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
        previous_bindings[app] = verify_bindings(app)
    touched = []
    try:
        for app, (worker, _) in APPS.items():
            touched.append(worker)
            # Pinned cf CLI retains secret_text bindings on code-only upload.
            subprocess.run(["pnpm","-C","apps/"+app,"exec","cf","deploy","--prebuilt","--no-provision","--message","GitHub main "+sha], cwd=ROOT, check=True)
            if not previous_bindings[app] <= verify_bindings(app):
                raise RuntimeError("Encrypted bindings lost: "+worker)
            if get_versions(worker) == previous[worker]:
                raise RuntimeError("No new version activated: "+worker)
            for attempt in range(4):
                try:
                    smoke(app)
                    break
                except Exception:
                    if attempt == 3:
                        raise
                    time.sleep(5)
        for app in APPS:
            smoke(app)
    except Exception:
        for worker in reversed(touched):
            try:
                if get_versions(worker) != previous[worker]:
                    api("/workers/scripts/"+worker+"/deployments",{"strategy":"percentage","versions":previous[worker],"annotations":{"workers/message":"Rollback failed GitHub release "+sha}})
                    if get_versions(worker) != previous[worker]:
                        raise RuntimeError("Rollback verification failed")
                print("Previous release restored:",worker,flush=True)
            except Exception:
                print("ROLLBACK FAILED:",worker,file=sys.stderr,flush=True)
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
