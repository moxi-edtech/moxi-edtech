"""Publish ONLY the synthetic Identity visual lab to the reserved staging Worker."""
import json
import os
from pathlib import Path
import subprocess
import urllib.request
from urllib.parse import urlsplit
from cloudflare_release import ACCOUNT, api, get_versions, probe

ROOT = Path(__file__).resolve().parents[2]
BRANCH = "refs/heads/feat/institutional-access-foundation"
WORKER = "klasse-app-homologacao"
HOST = "klasse-app-homologacao.fornet069.workers.dev"
URL = "https://" + HOST
BASE = "/workers/scripts/" + WORKER

def require_context(env):
    if (env.get("GITHUB_REF") != BRANCH
        or env.get("GITHUB_REPOSITORY") != "moxi-edtech/moxi-edtech"
        or env.get("GITHUB_EVENT_NAME") not in {"push", "workflow_dispatch"}
        or env.get("CLOUDFLARE_ACCOUNT_ID") != ACCOUNT
        or not env.get("CLOUDFLARE_API_TOKEN")):
        raise RuntimeError("Identity visual release context not authorized")

def validate_worker(settings, subdomain, domains):
    if any(b.get("type") != "assets" for b in settings.get("bindings", [])):
        raise RuntimeError("Worker has non-visual runtime bindings; refusing replacement")
    if any(d.get("service") == WORKER for d in domains):
        raise RuntimeError("Worker has a custom domain; refusing replacement")
    if subdomain.get("enabled") is not True or subdomain.get("previews_enabled") is not False:
        raise RuntimeError("Enable the exact workers.dev hostname with Access; keep preview URLs off")

def validate_access(apps, policies, auth_domain, status, location):
    matched = [a for a in apps if a.get("domain") == HOST and a.get("type") == "self_hosted"]
    if len(matched) != 1:
        raise RuntimeError("A dedicated exact-host Access application is required")
    if not policies or any(p.get("decision") not in {"allow", "deny"} for p in policies):
        raise RuntimeError("Access policy missing or contains a bypass/non-interactive decision")
    allowed = [p for p in policies if p.get("decision") == "allow"]
    # Only explicitly listed email identities; no everyone, domain or broad include.
    if not allowed or any(not p.get("include") or any(set(rule) != {"email"} or
        not rule["email"].get("email") for rule in p["include"]) for p in allowed):
        raise RuntimeError("Access requires explicit authorized email identities")
    parsed = urlsplit(location)
    if (status not in {302,303,307,308} or parsed.scheme != "https" or
        parsed.netloc != auth_domain or not parsed.path.startswith("/cdn-cgi/access/login/")):
        raise RuntimeError("Unauthenticated request did not reach the verified Access login")

def preflight():
    settings = api(BASE + "/settings")
    subdomain = api(BASE + "/subdomain")
    validate_worker(settings, subdomain, api("/workers/domains"))
    org = api("/access/organizations")
    auth_domain = org["auth_domain"]
    if not auth_domain.endswith(".cloudflareaccess.com"):
        raise RuntimeError("Unexpected Access organization")
    apps = api("/access/apps?per_page=100")
    matched = [a for a in apps if a.get("domain") == HOST and a.get("type") == "self_hosted"]
    if len(matched) != 1:
        raise RuntimeError("Dedicated exact-host Access application not found")
    policies = api("/access/apps/" + matched[0]["id"] + "/policies")
    for path in ("/", "/identity-lab.html", "/institutional-access.html"):
        status, headers, _ = probe(URL + path)
        validate_access(apps, policies, auth_domain, status, headers.get("Location", ""))
    return auth_domain

def branch_tip():
    request = urllib.request.Request(
        "https://api.github.com/repos/moxi-edtech/moxi-edtech/git/ref/heads/feat/institutional-access-foundation",
        headers={"Authorization":"Bearer "+os.environ["GH_TOKEN"],"User-Agent":"KLASSE-identity-lab","Accept":"application/vnd.github+json"})
    with urllib.request.urlopen(request,timeout=15) as response:
        return json.load(response)["object"]["sha"]

def main():
    require_context(os.environ)
    sha = os.environ["GITHUB_SHA"]
    if branch_tip() != sha:
        print("Superseded branch commit; not deploying")
        return
    preflight()
    previous = get_versions(WORKER)
    cwd = ROOT / "apps/web/visual-harness"
    # Dedicated static directory and config; never invoke the app production build or deploy.
    try:
        subprocess.run([str(cwd.parent / "node_modules/.bin/cf"),"deploy","./dist-identity-lab",
                        "--no-provision","--message","Identity visual lab "+sha],
                       cwd=cwd,env={**os.environ,"KLASSE_ID_VISUAL_ACCESS_VERIFIED":"true"},check=True)
        preflight()
        if get_versions(WORKER) == previous:
            raise RuntimeError("No new visual version activated")
    except Exception:
        # Fail closed even if a deployment unexpectedly changed routing.
        api(BASE + "/subdomain", {"enabled":False,"previews_enabled":False})
        if get_versions(WORKER) != previous:
            api(BASE + "/deployments", {"strategy":"percentage","versions":previous})
        raise
    print("Protected visual release:", URL + "/identity-lab.html", sha)

if __name__ == "__main__":
    main()
