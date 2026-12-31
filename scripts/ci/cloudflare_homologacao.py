"""Protected-main, code-only release for the two existing Access-protected staging Workers."""
import base64
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
from urllib.parse import urlencode, urlsplit
import cloudflare_release as shared
import cloudflare_stage_cli as stage_cli

ROOT = shared.ROOT
REPO = "moxi-edtech/moxi-edtech"
ACCOUNT = shared.ACCOUNT
PROJECT = "hjmcxqchhqrjxdwrootk"
HOST = {app: worker + ".fornet069.workers.dev" for app, worker in (
    ("auth", "klasse-auth-homologacao"), ("web", "klasse-app-homologacao"))}
WORKERS = {"auth": "klasse-auth-homologacao", "web": "klasse-app-homologacao"}
AUTH = "https://" + HOST["auth"]
APP = "https://" + HOST["web"]
OUT = Path(".cloudflare/output/v1")
WORKER = Path("workers/default")
MAX_BYTES = 1024 * 1024 * 1024
MAX_FILES = 25000
SHA = re.compile(r"[0-9a-f]{40}")
TOKEN_ID = re.compile(r"[0-9a-f]{32}")
REQUIRED = {"SUPABASE_URL", "SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_URL",
            "NEXT_PUBLIC_SUPABASE_ANON_KEY", "KLASSE_SESSION_HANDOFF_SECRET",
            "KLASSE_CONTEXT_COOKIE_SECRET"}
PROHIBITED = {"SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "AUTH_ADMIN_JOB_TOKEN"}
FLAGS = {"NEXT_PUBLIC_KLASSE_INSTITUTIONAL_STAFF", "NEXT_PUBLIC_KLASSE_CURRICULUM_SELF_SERVICE",
         "NEXT_PUBLIC_KLASSE_CURRICULUM_ATOMIC_EDIT"}

# Historical replay only: one named step of one named job in each workflow.
REPLAY_STEPS = {
    ".github/workflows/klasse-connect-full-schema.yml":
        "Replay full historical ledger plus Connect on disposable Supabase",
    ".github/workflows/super-admin-diagnostics-full-schema.yml":
        "Replay staged historical migrations in a fresh local Supabase without seed data",
}
PASSED = {"success", "neutral", "skipped"}

def require(condition, message):
    if not condition:
        raise RuntimeError(message)

def context():
    e = os.environ
    require(e.get("GITHUB_REF") == "refs/heads/main" and e.get("GITHUB_REPOSITORY") == REPO
            and e.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and e.get("KLASSE_CF_TARGET") == "homologacao", "Not an authorized staging dispatch")
    head, pr = e.get("STAGE_HEAD", ""), e.get("STAGE_PR", "")
    require(SHA.fullmatch(head) and re.fullmatch(r"[1-9][0-9]{0,7}", pr), "Invalid PR or head SHA")
    return head, pr

def get_json(url, token):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token,
        "Accept": "application/json", "User-Agent": "KLASSE-staging-release/1"})
    with urllib.request.build_opener(shared.NoRedirect()).open(req, timeout=30) as resp:
        return json.load(resp)

def gh(path):
    return get_json("https://api.github.com/repos/" + REPO + path, os.environ["GH_TOKEN"])

def replay_only_failure(run):
    """True only when the historical replay step is the sole failure of this run."""
    step_name = REPLAY_STEPS.get(run.get("path"))
    if not step_name or run.get("status") != "completed" or run.get("conclusion") != "failure":
        return False
    data = gh("/actions/runs/"+str(run["id"])+"/jobs?filter=latest&per_page=100")
    jobs = data.get("jobs", [])
    if not jobs or data.get("total_count") != len(jobs):
        return False
    failed = [j for j in jobs if j.get("conclusion") not in PASSED]
    if len(failed) != 1 or failed[0].get("name") != "full-schema" or failed[0].get("conclusion") != "failure":
        return False
    steps = [s for s in failed[0].get("steps", []) if s.get("conclusion") not in PASSED]
    return len(steps) == 1 and steps[0].get("name") == step_name and steps[0].get("conclusion") == "failure"

def candidate():
    head, num = context()
    pr = gh("/pulls/" + num)
    require(pr.get("state") == "open" and not pr.get("draft")
            and pr.get("head", {}).get("sha") == head
            and pr.get("head", {}).get("repo", {}).get("full_name") == REPO
            and pr.get("base", {}).get("ref") == "main"
            and pr.get("base", {}).get("repo", {}).get("full_name") == REPO,
            "PR is not an open, non-draft, same-repo main candidate at the exact SHA")
    # A PR build checks the head recorded by Actions, not a green check copied
    # from another commit. Require the complete existing production CI workflow.
    q = urlencode({"head_sha": head, "event": "pull_request", "per_page": 20})
    runs = gh("/actions/workflows/cloudflare-production.yml/runs?" + q).get("workflow_runs", [])
    matches = [r for r in runs if r.get("head_sha") == head and r.get("event") == "pull_request"
               and any(p.get("number") == int(num) for p in r.get("pull_requests", []))]
    require(matches, "No exact PR Cloudflare Production run")
    latest = max(matches, key=lambda r: (r.get("run_number", 0), r.get("run_attempt", 0)))
    require(latest.get("status") == "completed" and latest.get("conclusion") == "success",
            "Cloudflare Production is not green for this exact candidate")
    all_runs=gh("/actions/runs?"+urlencode({"head_sha":head,"event":"pull_request","per_page":100}))
    runs=all_runs.get("workflow_runs",[])
    require(runs and all_runs.get("total_count")==len(runs),"Exact-head workflow list absent or truncated")
    latest_by_workflow={}
    for run in runs:
        require(run.get("head_sha")==head and run.get("event")=="pull_request","Workflow candidate mismatch")
        key=run.get("workflow_id")
        old=latest_by_workflow.get(key)
        if old is None or (run["run_number"],run.get("run_attempt",0))>(old["run_number"],old.get("run_attempt",0)):
            latest_by_workflow[key]=run
    pending=[r for r in latest_by_workflow.values()
             if r.get("status")!="completed" or r.get("conclusion") not in PASSED]
    if os.environ.get("STAGE_ACCEPT_REPLAY_FAILURE")=="true":
        accepted=[r for r in pending if replay_only_failure(r)]
        for r in accepted:print("Accepted historical replay failure (staging only):",r["path"],r["id"])
        pending=[r for r in pending if r not in accepted]
    require(not pending,"Exact-head workflow checks incomplete or not green")
    # Confirm the full non-draft web suite actually ran, rather than merely
    # accepting a successful draft-scope workflow.
    jobs=gh("/actions/runs/"+str(latest["id"])+"/jobs?filter=latest&per_page=100").get("jobs",[])
    require(any(job.get("name")=="validate" and job.get("conclusion")=="success"
                and any(step.get("name")=="Full web unit suite before merge (no exclusions)"
                        and step.get("conclusion")=="success" for step in job.get("steps",[])) for job in jobs),
            "Full non-draft suite not confirmed")
    print("Approved candidate verified:", head, "PR", num)

def build_env():
    context()
    expected = {"NEXT_PUBLIC_SUPABASE_URL": "https://" + PROJECT + ".supabase.co",
        "NEXT_PUBLIC_KLASSE_K12_URL": APP, "NEXT_PUBLIC_KLASSE_AUTH_URL": AUTH,
        "NEXT_PUBLIC_KLASSE_FORMACAO_URL": APP, "NEXT_PUBLIC_BASE_URL": APP,
        "NEXT_PUBLIC_APP_URL": APP, "NEXT_PUBLIC_VALIDATION_BASE_URL": APP,
        "NEXT_PUBLIC_KLASSE_COOKIE_DOMAIN": "", "NEXT_PUBLIC_KLASSE_AUTH_COOKIE_DOMAIN": "",
        "NEXT_PUBLIC_KLASSE_COOKIE_SAMESITE": "lax", "NEXT_PUBLIC_KLASSE_AUTH_COOKIE_SAMESITE": "lax",
        **{flag: "true" for flag in FLAGS}, "KLASSE_INSTITUTIONAL_PORTAL": "true"}
    require(all(os.environ.get(k) == v for k, v in expected.items()), "Unexpected staging build environment")
    require(not any(os.environ.get(k) for k in ("CLOUDFLARE_API_TOKEN", "STAGE_CF_API_TOKEN",
           "STAGE_ACCESS_CLIENT_SECRET", *PROHIBITED)), "Deployment credentials must not enter build")
    try:
        key = os.environ["NEXT_PUBLIC_SUPABASE_ANON_KEY"]
        encoded = key.split(".")[1]
        jwt = json.loads(base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)))
    except (KeyError, ValueError, IndexError):
        raise RuntimeError("Expected staging public legacy anon key") from None
    require(jwt.get("ref") == PROJECT and jwt.get("role") == "anon", "Not the staging anon key")
    # Verify the supplied public key against the staging endpoint, never production.
    req = urllib.request.Request(expected["NEXT_PUBLIC_SUPABASE_URL"]+"/auth/v1/health",headers={"apikey":key})
    with urllib.request.build_opener(shared.NoRedirect()).open(req,timeout=20) as resp:
        require(resp.status == 200, "Staging Supabase public key rejected")
    print("Stage build configuration verified")

def safe_name(name):
    p = PurePosixPath(name)
    require(name and not p.is_absolute() and ".." not in p.parts and "\\" not in name
            and all(x not in ("", ".") for x in name.split("/")), "Unsafe artifact path")
    return p

def files(root):
    count = total = 0
    for path in sorted(root.rglob("*")):
        require(not path.is_symlink(), "Artifact symlinks forbidden")
        if path.is_dir():
            continue
        require(path.is_file(), "Artifact special file forbidden")
        rel = path.relative_to(root).as_posix()
        safe_name(rel)
        count += 1
        total += path.stat().st_size
        require(count <= MAX_FILES and total <= MAX_BYTES, "Artifact exceeds cap")
        yield rel, path

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024*1024), b""):
            h.update(chunk)
    return h.hexdigest()

def verify_config(app, tree, generated=False):
    require(json.loads((tree/"config.json").read_text())=={"producer":{"name":"@cloudflare/vite-plugin","version":"2.0.0-rc.0"},"buildContext":{"isPreview":False,"mode":"production"}},"Unexpected prebuilt build context")
    out=tree/WORKER
    cfg = json.loads((out/"worker.config.json").read_text())
    require(set(cfg) <= {"assets", "compatibilityDate", "compatibilityFlags", "domains", "env",
            "limits", "manifest", "name", "observability", "previewUrls", "workersDev"},
            "Unexpected infrastructure config")
    require(cfg.get("name") == WORKERS[app] and not cfg.get("domains")
            and cfg.get("workersDev") is (not generated) and cfg.get("previewUrls") is False
            and cfg.get("compatibilityDate")=="2026-11-23" and cfg.get("compatibilityFlags")==["nodejs_compat"], "Worker target or exposure mismatch")
    require(cfg.get("limits", {}).get("cpuMs", 1000) <= 1000 and
            cfg.get("limits", {}).get("subrequests", 100) <= 100, "Unauthorized resource increase")
    allowed_env = {"ASSETS"} if generated or app == "auth" else {"ASSETS", "KLASSE_AUTH_URL"}
    require(set(cfg.get("env",{})) == allowed_env, "Unexpected or privileged artifact binding")
    require(cfg.get("assets") == {"htmlHandling":"none","notFoundHandling":"none",
            "runWorkerFirst":["/*","!/_next/static/*","!/*/_next/static/*"]}, "Asset routing changed")
    require(cfg.get("env",{}).get("ASSETS") in ({"type":"assets"}, {"type":"assets","name":"ASSETS"}),
            "Unexpected asset binding")
    if not generated and app == "web":
        require(cfg["env"]["KLASSE_AUTH_URL"] == {"type":"text","value": AUTH+"/login"},
                "Wrong login binding")
    require(cfg.get("manifest")=={"type":"partial","mainModule":"index.js","modules":{}}, "Unexpected prebuilt manifest")
    require((out/"bundle/index.js").is_file(), "Missing prebuilt main module")
    require(json.loads((out/"vinext-externals.json").read_text())==[],"Unexpected external modules in prebuilt output")
    require(cfg.get("observability")=={"enabled":True,"redactQueryString":True,"logs":{"enabled":True,"headSamplingRate":0.1},"traces":{"enabled":True,"headSamplingRate":0.05}},"Unexpected telemetry configuration")
    stage_ref_seen=False
    for rel,path in files(tree):
        require(rel in {"config.json","workers/default/worker.config.json","workers/default/vinext-externals.json"}
                or rel.startswith(("workers/default/bundle/","workers/default/assets/")), "Unexpected prebuilt file")
        if path.suffix in {".js",".mjs",".cjs",".json",".html"}:
            data=path.read_bytes()
            require(shared.PROJECT.encode() not in data,"Production Supabase URL found in prebuilt output")
            stage_ref_seen=stage_ref_seen or (PROJECT+".supabase.co").encode() in data
    require(stage_ref_seen,"No staging Supabase host in prebuilt executable output")
    return cfg

def pack(candidate_root, archive):
    head, _ = context()
    require(subprocess.check_output(["git","rev-parse","HEAD"],cwd=candidate_root,text=True).strip() == head,
            "Candidate worktree changed")
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        for app in WORKERS:
            source=candidate_root/"apps"/app/OUT
            cfg=verify_config(app,source,generated=True)
            out=root/app
            out.mkdir()
            for rel,path in files(source):
                if rel.startswith("workers/default/bundle/") and rel.endswith(".map"):
                    continue  # server maps only; preserve static asset maps
                dest=out/rel
                dest.parent.mkdir(parents=True,exist_ok=True)
                shutil.copyfile(path,dest)
                require(digest(path)==digest(dest),"Artifact copy mismatch")
            # Generated output remains non-exposed. The trusted packer reconciles
            # the version-only upload config with the *existing* Access-protected
            # workers.dev address; deploy checks that address and Access before
            # and after activation. No route/subdomain update is performed.
            cfg["workersDev"]=True
            if app=="web":
                cfg["env"]["KLASSE_AUTH_URL"]={"type":"text","value":AUTH+"/login"}
            (out/WORKER/"worker.config.json").write_text(json.dumps(cfg,indent=2))
            verify_config(app,out)
        manifest={"sha":head,"files":{rel:digest(p) for rel,p in files(root)}}
        (root/"stage-manifest.json").write_text(json.dumps(manifest,sort_keys=True))
        with tarfile.open(archive,"w:gz") as tar:
            for rel,p in files(root):
                tar.add(p,arcname=rel,recursive=False)
    print("Staging artifact packed:",head)

def unpack(archive):
    head,_=context()
    unpack_for_head(archive,head)

def unpack_for_head(archive,head):
    require(SHA.fullmatch(head),"Invalid staging artifact head")
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp); count=total=0; seen=set()
        with tarfile.open(archive,"r:gz") as tar:
            for member in tar:
                name=safe_name(member.name)
                require(member.isfile() and str(name) not in seen, "Duplicate or non-regular artifact member")
                require(name.parts[0] in WORKERS or str(name)=="stage-manifest.json","Unexpected artifact member")
                seen.add(str(name));count+=1;total+=member.size
                require(count<=MAX_FILES and total<=MAX_BYTES,"Artifact exceeds cap")
                dest=root/name;dest.parent.mkdir(parents=True,exist_ok=True)
                with tar.extractfile(member) as src, dest.open("xb") as out:
                    shutil.copyfileobj(src,out)
        manifest=json.loads((root/"stage-manifest.json").read_text())
        actual={rel:digest(p) for rel,p in files(root) if rel!="stage-manifest.json"}
        require(manifest=={"sha":head,"files":actual},"Artifact digest or candidate mismatch")
        for app in WORKERS:
            out=root/app
            verify_config(app,out)
            require(not any((out/WORKER/"bundle").rglob("*.map")),"Server maps must not be uploaded")
            # Reuse trusted main's static-cache normalizer; never run PR scripts here.
            script=ROOT/"apps/web/scripts/qa/normalize-vinext-asset-headers.mjs"
            code="import {normalizeFile} from "+json.dumps(script.as_uri())+"; await normalizeFile(process.argv[1]);"
            subprocess.run(["node","--input-type=module","-e",code,str(out/WORKER/"assets/_headers")],check=True)
            destination=ROOT/"apps"/app/OUT
            require(not destination.exists(),"Unexpected pre-existing release output")
            destination.parent.mkdir(parents=True,exist_ok=True)
            shutil.copytree(out,destination)
    print("Staging artifact verified:",head)

def cf(path, body=None):
    # Only a fixed stage Worker may ever be selected by the trusted release script.
    require(any(path.startswith("/workers/scripts/"+w+"/") or (body is None and path=="/workers/services/"+w) for w in WORKERS.values()),
            "Non-staging Cloudflare mutation or read denied")
    return shared.api(path,body)

def active(worker):
    data=cf("/workers/scripts/"+worker+"/deployments")
    result=data["deployments"][0]
    require(len(result["versions"])==1 and result["versions"][0]["percentage"]==100,
            "Refusing split traffic")
    return result

def subdomain(worker):
    state=cf("/workers/scripts/"+worker+"/subdomain")
    require(state.get("enabled") is True and state.get("previews_enabled") is False,
            "Existing stage hostname or preview setting differs")

def bindings(app, version):
    data=cf("/workers/scripts/"+WORKERS[app]+"/versions/"+version)
    require(data.get("id")==version,"Unexpected version metadata")
    values=data.get("resources",{}).get("bindings",[])
    names={b["name"] for b in values if b.get("type")=="secret_text"}
    require(REQUIRED<=names and not PROHIBITED & {b["name"] for b in values},
            "Stage bindings missing or privileged production binding present")
    require(all(b.get("type") in {"assets","secret_text","plain_text"} for b in values),"Unexpected resource binding")
    if app=="web":
        require(any(b.get("name")=="KLASSE_AUTH_URL" and b.get("type")=="plain_text"
                    and b.get("text")==AUTH+"/login" for b in values),"Stage auth URL mismatch")
    return names,{b["name"]:b.get("text") for b in values if b.get("type")=="plain_text"}

def wait(worker,expected,previous,deployment_id=None):
    for attempt in range(shared.ACTIVATION_ATTEMPTS):
        d=active(worker)
        if d["versions"]==expected and (deployment_id is None or d["id"]==deployment_id):return
        require(d["versions"] in (expected,previous),"Unrelated deployment detected")
        if attempt+1<shared.ACTIVATION_ATTEMPTS:time.sleep(shared.ACTIVATION_DELAY)
    raise RuntimeError("Timed out verifying stage activation")

def probe(url, machine=False):
    require(urlsplit(url).netloc in HOST.values() and urlsplit(url).scheme=="https","Unexpected smoke host")
    headers={"Cache-Control":"no-cache","User-Agent":"KLASSE-stage-smoke/1"}
    if machine:
        headers.update({"CF-Access-Client-Id":os.environ["STAGE_ACCESS_CLIENT_ID"],
                        "CF-Access-Client-Secret":os.environ["STAGE_ACCESS_CLIENT_SECRET"]})
    try:
        resp=urllib.request.build_opener(shared.NoRedirect()).open(urllib.request.Request(url,headers=headers),timeout=20)
    except urllib.error.HTTPError as exc:
        resp=exc
    with resp:return resp.code,resp.headers,resp.read(65536)

def smoke(app,perimeter_only):
    base="https://"+HOST[app]
    code,headers,_=probe(base+("/login" if app=="auth" else "/api/health"))
    target=urlsplit(headers.get("Location",""))
    require(code in (302,303,307,308) and target.scheme=="https"
            and target.hostname and target.hostname.endswith(".cloudflareaccess.com"),
            "Anonymous Cloudflare Access perimeter failed")
    if perimeter_only:return
    if app=="auth":
        code,headers,body=probe(AUTH+"/login",True)
        require(code==200 and b"KLASSE" in body and "no-store" in headers.get("Cache-Control",""),
                "Staging auth health failed")
    else:
        code,_,body=probe(APP+"/api/health",True)
        health=json.loads(body)
        require(code==200 and health.get("ok") and health.get("auth",{}).get("ok")
                and health.get("supabase",{}).get("host")==PROJECT+".supabase.co"
                and health.get("env",{}).get("hasServiceKey") is False,"Stage upstream isolation failed")
        code,headers,_=probe(APP+"/",True)
        target=urlsplit(headers.get("Location",""))
        require(code in (302,303,307,308) and target.scheme=="https"
                and target.netloc==HOST["auth"] and target.path=="/login","Stage auth redirect failed")
        for path in ("/api/super-admin/escolas/list","/api/super-admin/escolas"):
            require(probe(APP+path,True)[0] in (401,403),"Anonymous application authorization failed")

def upload_failure_summary(app,result):
    return stage_cli.summary(app,result)

def tooling_preflight():
    context()
    unprivileged_tooling()

def unprivileged_tooling():
    stage_cli.real_prompt_contract(ROOT)
    for app in WORKERS:
        verify_config(app,ROOT/"apps"/app/OUT)
        stage_cli.dry_run(ROOT,app)

def tooling_contract(archive):
    # Fixed public CI proof only, never deployment authority. The artifact
    # manifest must be the previously built exact consolidated QA candidate.
    require(os.environ.get("GITHUB_EVENT_NAME")=="pull_request"
        and os.environ.get("GITHUB_REPOSITORY")==REPO
        and os.environ.get("GITHUB_HEAD_REF") in {"fix/qa-stage-api-origin-exact-confirmation","fix/qa-api-origin-fiscal-985"},
        "Not the exact unprivileged QA tooling PR contract")
    require(not any(os.environ.get(k) for k in ("STAGE_CF_API_TOKEN","CLOUDFLARE_API_TOKEN",
        "STAGE_ACCESS_CLIENT_ID","STAGE_ACCESS_CLIENT_SECRET","GH_TOKEN","CLOUDFLARE_API_KEY","CF_API_TOKEN")),
        "Credential present in QA tooling PR contract")
    unpack_for_head(archive,stage_cli.FISCAL_HEAD if os.environ.get("GITHUB_HEAD_REF")=="fix/qa-api-origin-fiscal-985" else stage_cli.HEAD)
    unprivileged_tooling()

def approved_worker(app, version, expected_app_version, head):
    return stage_cli.verify_baseline(app,version,expected_app_version,
        cf("/workers/scripts/"+WORKERS[app]+"/versions/"+version),
        cf("/workers/services/"+WORKERS[app]),head=head)

def verify_approved_dispatch(e,head):
    # Only one fresh, explicitly approved dispatch following the exact prior
    # recorded abort. No retries or unrelated immediate predecessors.
    require(head in {stage_cli.HEAD,stage_cli.FISCAL_HEAD},"Unexpected approval head")
    prior_id,prior_attempt=(52978196825,1) if head==stage_cli.FISCAL_HEAD else (52949677658,2)
    prior=gh("/actions/runs/"+str(prior_id))
    require(prior.get("run_attempt")==prior_attempt and prior.get("status")=="completed"
        and prior.get("conclusion")=="failure" and prior.get("event")=="workflow_dispatch",
        "Expected prior stage deployment abort missing")
    runs=gh("/actions/workflows/cloudflare-homologacao.yml/runs?branch=main&event=workflow_dispatch&per_page=2").get("workflow_runs",[])
    require(len(runs)==2 and str(runs[0].get("id"))==e.get("GITHUB_RUN_ID")
        and runs[1].get("id")==prior_id,"API-origin approval has already been dispatched or stage history changed")

def deploy():
    head,pr=context()
    e=os.environ
    override=stage_cli.approval(e,head,pr)
    if override:verify_approved_dispatch(e,head)
    require(re.fullmatch(r"[1-9][0-9]*",e.get("GITHUB_RUN_ID","")) and re.fullmatch(r"[1-9][0-9]*",e.get("GITHUB_RUN_ATTEMPT","")),"Missing release run identity")
    require(e.get("CLOUDFLARE_ACCOUNT_ID")==ACCOUNT and TOKEN_ID.fullmatch(e.get("STAGE_CF_TOKEN_ID",""))
            and e.get("STAGE_CF_API_TOKEN") and not e.get("CLOUDFLARE_API_TOKEN"),"Stage deployment credential missing or contaminated")
    verified=get_json("https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT+"/tokens/verify",e["STAGE_CF_API_TOKEN"])
    require(verified.get("success") and verified.get("result",{}).get("status")=="active"
            and verified["result"].get("id")==e["STAGE_CF_TOKEN_ID"],"Wrong staging-only account credential")
    perimeter_only=e.get("STAGE_PERIMETER_ONLY")=="true"
    require(perimeter_only or (e.get("STAGE_ACCESS_CLIENT_ID") and e.get("STAGE_ACCESS_CLIENT_SECRET")),
            "Machine smoke credentials missing (or explicitly choose perimeter-only)")
    candidate()
    e["CLOUDFLARE_API_TOKEN"]=e["STAGE_CF_API_TOKEN"]  # pinned CLI and existing API helper
    old={}; old_bindings={}; attempted={}; touched=[]; interactive={}
    for app,worker in WORKERS.items():
        verify_config(app,ROOT/"apps"/app/OUT)
        subdomain(worker)
        old[worker]=active(worker)["versions"]
        old_bindings[app]=bindings(app,old[worker][0]["version_id"])
        smoke(app,True) # require the existing Access perimeter; allow recovery from broken application health
        if override:
            interactive[app]=approved_worker(app,old[worker][0]["version_id"],e["STAGE_EXPECTED_QA_APP_VERSION"],head)
    try:
        for app,worker in WORKERS.items():
            candidate()
            require(active(worker)["versions"]==old[worker],"Stage version changed concurrently")
            # Upload immutable versions only (no triggers/routes/subdomain modifications).
            # Never pass the Access or GH token to the subprocess.
            cli_env={k:v for k,v in e.items() if k not in {"STAGE_ACCESS_CLIENT_ID","STAGE_ACCESS_CLIENT_SECRET","GH_TOKEN","STAGE_CF_API_TOKEN"}}
            message="GitHub homologacao "+head+" "+os.environ["GITHUB_RUN_ID"]+"."+os.environ["GITHUB_RUN_ATTEMPT"]
            command=stage_cli.command(app,["workers","versions","create","--prebuilt","--message",message])
            if interactive.get(app):
                require(approved_worker(app,old[worker][0]["version_id"],e["STAGE_EXPECTED_QA_APP_VERSION"],head),
                        "Stage API-origin source changed before confirmation")
                result=stage_cli.interactive_upload(ROOT,app,command,cli_env,head=head)
            else:
                result=subprocess.run(command,cwd=ROOT,env=cli_env,stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,text=True,stdin=subprocess.DEVNULL,check=False)
            if result.returncode!=0:
                raise RuntimeError(upload_failure_summary(app,result))
            uploaded=[]
            for attempt in range(shared.ACTIVATION_ATTEMPTS):
                versions=cf("/workers/scripts/"+worker+"/versions").get("items",[])
                uploaded=[v["id"] for v in versions if v.get("annotations",{}).get("workers/message")==message]
                if uploaded:break
                time.sleep(shared.ACTIVATION_DELAY)
            require(len(uploaded)==1 and uploaded[0]!=old[worker][0]["version_id"],"Missing or ambiguous uploaded version")
            attempted[worker]=[{"version_id":uploaded[0],"percentage":100}]
            require(bindings(app,uploaded[0])==old_bindings[app],"Stage bindings changed before activation")
            subdomain(worker)
        # Verify both uploads and their binding sets before activating either Worker.
        for app,worker in WORKERS.items():
            candidate()
            subdomain(worker)
            require(active(worker)["versions"]==old[worker],"Stage deployment changed since upload")
            touched.append(worker)
            activation=cf("/workers/scripts/"+worker+"/deployments",{"strategy":"percentage","versions":attempted[worker],
                "annotations":{"workers/message":message}})
            require(activation.get("id"),"Missing activation deployment ID")
            wait(worker,attempted[worker],old[worker],activation["id"])
            subdomain(worker)
        for app,worker in WORKERS.items():
            require(active(worker)["versions"]==attempted[worker],"Stage version changed before smoke")
            for attempt in range(4):
                try:smoke(app,perimeter_only);break
                except Exception:
                    if attempt==3:raise
                    time.sleep(5)
    except Exception:
        for worker in reversed(touched):
            try:
                current=active(worker)
                message=current.get("annotations",{}).get("workers/message")
                require(current["versions"] in (old[worker],attempted.get(worker)) or message=="GitHub homologacao "+head+" "+os.environ["GITHUB_RUN_ID"]+"."+os.environ["GITHUB_RUN_ATTEMPT"],
                        "Unrelated stage deployment; refusing rollback")
                rollback=cf("/workers/scripts/"+worker+"/deployments",{"strategy":"percentage","versions":old[worker],
                    "annotations":{"workers/message":"Rollback failed GitHub homologacao "+head}})
                require(rollback.get("id"),"No rollback deployment ID")
                wait(worker,old[worker],attempted.get(worker) or current["versions"],rollback["id"])
                print("Previous staging version restored:",worker)
            except Exception as exc:
                print("STAGING ROLLBACK FAILED:",worker,type(exc).__name__,file=sys.stderr)
        raise
    print("Stage release",head,"Access perimeter only; application health NOT certified" if perimeter_only else "machine health passed; interactive QA still required")
    for worker,versions in attempted.items():print(worker,versions[0]["version_id"])
    # Export only non-secret immutable deployment IDs after successful smoke.
    if e.get("GITHUB_OUTPUT"):
        with open(e["GITHUB_OUTPUT"],"a",encoding="utf-8") as output:
            output.write("app_version="+attempted[WORKERS["web"]][0]["version_id"]+"\n")
            output.write("auth_version="+attempted[WORKERS["auth"]][0]["version_id"]+"\n")

if __name__=="__main__":
    cmd=sys.argv[1:]
    if cmd==["candidate"]:candidate()
    elif cmd==["build-env"]:build_env()
    elif len(cmd)==3 and cmd[0]=="pack":pack(Path(cmd[1]),Path(cmd[2]))
    elif len(cmd)==2 and cmd[0]=="unpack":unpack(Path(cmd[1]))
    elif cmd==["tooling-preflight"]:tooling_preflight()
    elif len(cmd)==2 and cmd[0]=="tooling-contract":tooling_contract(Path(cmd[1]))
    elif cmd==["deploy"]:deploy()
    else:raise SystemExit("candidate | build-env | pack CANDIDATE ARCHIVE | unpack ARCHIVE | tooling-preflight | tooling-contract ARCHIVE | deploy")
