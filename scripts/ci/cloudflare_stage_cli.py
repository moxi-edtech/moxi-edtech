"""Exact, credential-free tooling check and one-release QA CLI confirmation."""
import errno
import fcntl
import hashlib
import json
import os
import pty
import re
import selectors
import signal
import struct
import subprocess
import tempfile
import termios
import time
import types

WORKERS = {"auth": "klasse-auth-homologacao", "web": "klasse-app-homologacao"}
HEAD = "a1c417cfdf75711906fa3cc035923211b53d5032"
AUTH_VERSION = "836e4814-f504-4a29-a620-174d5e937efe"
ETAGS = {
    "auth": "6f9c6859cce4d256337d3aeb4d9706c3c0ca1e9762363b1895bbe2018b23de14",
    "web": "2d9cd1ec0dce5e043546819f20eaf2e31bc139cd775f2fd81e2bd45833e9d500",
}
BINDING_SHAS = {
    "auth": "0867e36f821826ffdf2d8db1bfdc742a86d5a0fc75b2bccadbc523c69895ce8a",
    "web": "ff0edad5882c62a1ff74173f3cb8b6a7eabbfca0d1698fe4e8b7db3509ff0251",
}
PLAIN_SHAS = {
    "auth": "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
    "web": "0988a414f28782b609a400e3ee552a1560d5aff195b497b908ce18b44f96e6cd",
}
# One explicit, exact follow-up to the failed #985 stage run 52978196825.
# The verified Cloudflare state did not activate either candidate Worker.
FISCAL_HEAD = "23c4c7962a61a4c013539edc028605016de9c8ff"
FISCAL_APP_VERSION = "ba7bc6b5-5309-4aca-9f16-0616464159f3"
FISCAL_AUTH_VERSION = "21b62412-1d13-4cc8-8126-5e3d744a947a"
FISCAL_ETAGS = {
    "auth": "006eee4995f2d0dd703695d591d604014602fd0c30be4a7454547d7ccf11063c",
    "web": "ad8a4a621fedd0f6f5ee3ed1e470b4a9d7be5375c66e9b9ca826ec8ce6350831",
}
FISCAL_BINDING_SHAS = {
    "auth": "0867e36f821826ffdf2d8db1bfdc742a86d5a0fc75b2bccadbc523c69895ce8a",
    "web": "bc2165f106e2f54f5d63af20b6cbceef36fc1557a8a6e0987bbaf16067e60462",
}
UUID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
VERSION = "1.0.0-rc.7"
WARNING = "You are about to upload a Worker that was last updated via the script API."
EXPLANATION = "Edits that have been made via the script API will be overridden by your local code and config."
QUESTION = "Would you like to continue?"
MAX_OUTPUT = 2 * 1024 * 1024

def require(value, message):
    if not value:
        raise RuntimeError(message)

def clean(raw):
    return re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)", "",
                  raw if isinstance(raw, str) else "")

def summary(app, result, phase="upload"):
    require(app in WORKERS and phase in {"upload", "version", "help", "dry-run"}, "Unexpected diagnostic scope")
    output = clean(getattr(result, "stdout", None))
    codes = sorted(set(re.findall(r"(?i)\bcode\s*[:=]\s*([0-9]{3,7})\b", output)))[:10]
    statuses = sorted(set(re.findall(r"(?i)\b(?:HTTP(?: status)?|status(?: code)?)\s*[:=]?\s*([45][0-9]{2})\b", output)))[:10]
    categories = {
        "api-origin-confirmation": r"You are about to upload a Worker that was last updated via the script API",
        "strict-mode-conflict": r"Aborting the upload operation because of conflicts",
        "dashboard-config-conflict": r"differs from the remote configuration of your Worker set via the Cloudflare Dashboard",
        "command-not-found": r"command not found|ERR_PNPM_EXEC_COMMAND_NOT_FOUND|ENOENT",
        "pnpm": r"ERR_PNPM_[A-Z0-9_]+|pnpm: Command failed",
        "invalid-cli-argument": r"Unknown argument|Unknown option|Not enough non-option arguments|Invalid option",
        "asset-upload": r"assets?[- ]upload|uploading assets",
        "artifact-config": r"prebuilt|configuration|config\.json",
        "bundle-size": r"(?:script|worker|bundle|module|payload|request) (?:is )?too large|size limit|exceeds.{0,40}(?:size|limit)",
        "module-limit": r"too many modules|module.{0,20}limit",
        "authentication": r"unauthenticated|unauthorized|authentication error|invalid (?:api )?token",
        "permissions": r"permission denied|forbidden|insufficient permissions",
        "binding": r"(?:binding|secret).{0,40}(?:invalid|missing|not found|already exists|required)|(?:invalid|missing) (?:binding|secret)",
        "network": r"ECONNRESET|ETIMEDOUT|ENOTFOUND|network error|timed? out|fetch failed",
        "rate-limit": r"rate limit|too many requests",
        "api-request": r"API request failed|Cloudflare API",
        "validation": r"validation failed|invalid module|invalid argument|invalid request|cannot find module",
        "cli-runtime": r"out of memory|heap limit|(?:TypeError|ReferenceError|SyntaxError)|segmentation fault",
        "unknown-prompt": r"QA_INTERACTIVE_UNEXPECTED_PROMPT",
        "interactive-timeout": r"QA_INTERACTIVE_TIMEOUT",
        "interactive-output-limit": r"QA_INTERACTIVE_OUTPUT_LIMIT",
        "expected-prompt-missing": r"QA_INTERACTIVE_EXPECTED_PROMPT_MISSING",
    }
    hits = [name for name, pattern in categories.items() if re.search(pattern, output, re.I)]
    return ("Stage version upload failed: app=" + app + " phase=" + phase
            + " exit=" + str(result.returncode) + " output_bytes=" + str(len(output.encode("utf8")))
            + " lines=" + str(len(output.splitlines())) + " http=" + ",".join(statuses)
            + " cf_codes=" + ",".join(codes) + " categories=" + ",".join(hits or ["unclassified"]))

def command(app, args):
    require(app in WORKERS, "Unknown stage CLI worker")
    return ["pnpm", "-C", "apps/"+app, "exec", "cf", *args]

def dry_run(root, app):
    e=os.environ
    require(not any(e.get(k) for k in ("STAGE_CF_API_TOKEN","CLOUDFLARE_API_TOKEN",
        "STAGE_ACCESS_CLIENT_ID","STAGE_ACCESS_CLIENT_SECRET","GH_TOKEN","CLOUDFLARE_API_KEY","CF_API_TOKEN")),
        "Credential present in CLI dry-run step")
    with tempfile.TemporaryDirectory(prefix="klasse-cf-dry-") as home:
        safe = {k:e[k] for k in ("PATH","PNPM_HOME","SYSTEMROOT","TMPDIR","LANG","LC_ALL") if k in e}
        safe.update({"HOME":home,"XDG_CONFIG_HOME":home,"CI":"true","NO_COLOR":"1",
                     "CLOUDFLARE_SEND_METRICS":"false","WRANGLER_SEND_METRICS":"false"})
        for phase,args in (("version",["--version"]),
                ("help",["workers","versions","create","--help"]),
                ("dry-run",["workers","versions","create","--prebuilt","--dry-run",
                            "--message","KLASSE homologacao unprivileged preflight"])):
            try:
                result=subprocess.run(command(app,args),cwd=root,env=safe,stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,text=True,stdin=subprocess.DEVNULL,timeout=180,check=False)
            except (OSError, subprocess.TimeoutExpired):
                raise RuntimeError("Stage CLI preflight failed: app="+app+" phase="+phase+" categories=command-not-found-or-timeout") from None
            if result.returncode:
                raise RuntimeError(summary(app,result,phase))
            output=clean(result.stdout)
            if phase=="version":
                require(re.search(r"(?m)^"+re.escape(VERSION)+r"$",output), "Unexpected pinned stage CLI version")
            elif phase=="help":
                require("--prebuilt" in output and "--dry-run" in output and
                        "without actually uploading" in output,"Pinned CLI has no verified dry-run contract")
        print("Stage unprivileged prebuilt CLI dry-run passed:",app,VERSION)

def compact_hash(rows):
    return hashlib.sha256(json.dumps(sorted(rows,key=lambda row:row[0]),
            ensure_ascii=False,separators=(",",":")).encode("utf8")).hexdigest()

def approval(e, head, pr):
    if e.get("STAGE_CONFIRM_API_ORIGIN_QA")!="true":
        require(not e.get("STAGE_EXPECTED_QA_APP_VERSION"),"Unexpected stage override version without approval")
        return False
    app_version=e.get("STAGE_EXPECTED_QA_APP_VERSION","")
    old_candidate=head==HEAD and pr=="999" and UUID.fullmatch(app_version)
    fiscal_candidate=head==FISCAL_HEAD and pr=="985" and app_version==FISCAL_APP_VERSION
    require((old_candidate or fiscal_candidate) and e.get("GITHUB_RUN_ATTEMPT")=="1"
        and e.get("STAGE_PERIMETER_ONLY")=="true",
        "API-origin approval restricted to exact approved QA dispatch and app version")
    return True

def verify_baseline(app,version,expected_app,version_data,service_data,head=HEAD):
    require(head in {HEAD,FISCAL_HEAD},"Unknown approved stage candidate")
    fiscal=head==FISCAL_HEAD
    require(not fiscal or expected_app==FISCAL_APP_VERSION,"Fiscal stage version mismatch")
    auth_version=FISCAL_AUTH_VERSION if fiscal else AUTH_VERSION
    etags=FISCAL_ETAGS if fiscal else ETAGS
    binding_shas=FISCAL_BINDING_SHAS if fiscal else BINDING_SHAS
    require(app in WORKERS and version==(auth_version if app=="auth" else expected_app),
            "API-origin approval active version drift")
    resources=version_data.get("resources",{})
    values=resources.get("bindings",[])
    require(version_data.get("id")==version and resources.get("script",{}).get("etag")==etags[app]
            and isinstance(values,list),"API-origin approval code etag drift")
    require(all(isinstance(b.get("name"),str) and isinstance(b.get("type"),str) for b in values),
            "API-origin approval binding shape drift")
    require(compact_hash([[b["name"],b["type"]] for b in values])==binding_shas[app]
        and compact_hash([[b["name"],b.get("text")] for b in values if b["type"]=="plain_text"])==PLAIN_SHAS[app],
        "API-origin approval binding or plain-text parity drift")
    source=service_data.get("default_environment",{}).get("script",{}).get("last_deployed_from")
    require(source==("api" if app=="auth" else "dash"),"API-origin approval unexpected service origin")
    print("Stage exact approved QA baseline verified:",app,"origin="+source)
    return source=="api"

def prompt_action(raw, accepted=False):
    output=clean(raw)
    normalized=" ".join(re.sub(r"[\u2500-\u25ff]"," ",output).split())
    if any(s in normalized for s in ("set via the Cloudflare Dashboard","Do you want to continue?",
                                    "Would you like to update the local config file","Invalid option",
                                    "Unknown argument","already exists in your account")):
        return "deny"
    if accepted:
        # Clack redraws after submit. Never send another character.
        return "wait"
    at=normalized.find(QUESTION)
    if at<0:
        return "wait"
    before=normalized[:at]
    warning=before.rfind(WARNING)
    if warning<0 or EXPLANATION not in before[warning:]:
        return "deny"
    tail=normalized[at+len(QUESTION):]
    if re.search(r"\bYes\s*/\s*No\b",tail):
        return "accept"
    return "wait"

def interactive_upload(root,app,cmd,cli_env,timeout=180,head=HEAD):
    # Only auth is expected API-origin; no interactive approval for app/dash.
    require(head in {HEAD,FISCAL_HEAD} and app=="auth" and len(cmd)==11 and cmd[:9]==command(app,["workers","versions","create","--prebuilt"])
            and cmd[9]=="--message" and re.fullmatch(r"GitHub homologacao "+head+r" [1-9][0-9]*\.1",cmd[10]),
            "Unexpected interactive stage command")
    tty_env={k:v for k,v in cli_env.items() if k not in {"CLOUDFLARE_PAGES","CLOUDFLARE_WORKERS"}}
    tty_env.update({"CI":"false","TERM":"xterm","NO_COLOR":"1"})
    return run_prompt(root,cmd,tty_env,timeout,app,report=True)

def run_prompt(root,cmd,env,timeout,app,report=False):
    # Only called from the guarded exact candidate path. All child terminal
    # output captured in memory; no tee/debug/log file or arbitrary reply.
    master,slave=pty.openpty()
    process=None;raw=bytearray();accepted=False;diagnostic=""
    try:
        fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack("HHHH",40,240,0,0))
        process=subprocess.Popen(cmd,cwd=root,env=env,stdin=slave,stdout=slave,
                                 stderr=slave,start_new_session=True)
        os.close(slave);slave=None
        deadline=time.monotonic()+timeout
        with selectors.DefaultSelector() as selector:
            selector.register(master,selectors.EVENT_READ)
            while True:
                if time.monotonic()>=deadline:
                    diagnostic="QA_INTERACTIVE_TIMEOUT";break
                if not selector.select(timeout=min(0.25,max(0,deadline-time.monotonic()))):
                    if process.poll() is not None:break
                    continue
                try:chunk=os.read(master,65536)
                except OSError as exc:
                    if exc.errno==errno.EIO:break
                    raise
                if not chunk:break
                raw.extend(chunk)
                if len(raw)>MAX_OUTPUT:
                    diagnostic="QA_INTERACTIVE_OUTPUT_LIMIT";break
                action=prompt_action(raw.decode("utf8","replace"),accepted)
                if action=="deny":
                    diagnostic="QA_INTERACTIVE_UNEXPECTED_PROMPT";break
                if action=="accept":
                    os.write(master,b"y")
                    accepted=True
                    if report:print("Stage exact API-origin confirmation accepted:",app)
        if diagnostic and process.poll() is None:
            os.killpg(process.pid,signal.SIGKILL)
        code=process.wait(timeout=10)
        if not accepted and code==0:
            diagnostic="QA_INTERACTIVE_EXPECTED_PROMPT_MISSING"
        return types.SimpleNamespace(returncode=1 if diagnostic else code,
                stdout=raw.decode("utf8","replace")+"\n"+diagnostic)
    finally:
        if process is not None and process.poll() is None:
            os.killpg(process.pid,signal.SIGKILL);process.wait(timeout=10)
        if slave is not None:os.close(slave)
        os.close(master)

def real_prompt_contract(root):
    """Exercise the actual pinned cf Clack dialog, without a Worker or token."""
    e=os.environ
    require(not any(e.get(k) for k in ("STAGE_CF_API_TOKEN","CLOUDFLARE_API_TOKEN",
        "STAGE_ACCESS_CLIENT_ID","STAGE_ACCESS_CLIENT_SECRET","CLOUDFLARE_API_KEY","CF_API_TOKEN")), 
        "Credential present in synthetic prompt contract")
    package=root/"apps"/"auth"/"node_modules"/"cf"
    require(json.loads((package/"package.json").read_text()).get("version")==VERSION, "Unexpected synthetic dialog CLI version")
    dialog=package/"dist"/"dialog-X4-7YQ_S.mjs"
    require(dialog.is_file(),"Pinned confirmation dialog missing")
    code="import {t as confirm} from "+json.dumps(dialog.resolve().as_uri())+";"
    code+="console.error("+json.dumps(WARNING+"\n"+EXPLANATION)+");"
    # This invokes the exact package's actual interactive prompt and waits
    # for it to submit. If y only selected a control without submitting,
    # the controller would time out and the contract would fail.
    code+="const accepted=await confirm("+json.dumps(QUESTION)+",{defaultValue:false,fallbackValue:false});process.exitCode=accepted?0:9;"
    with tempfile.TemporaryDirectory(prefix="klasse-cf-prompt-") as home:
        safe={k:e[k] for k in ("PATH","PNPM_HOME","SYSTEMROOT","TMPDIR","LANG","LC_ALL") if k in e}
        safe.update({"HOME":home,"XDG_CONFIG_HOME":home,"CI":"false","TERM":"xterm","NO_COLOR":"1"})
        result=run_prompt(root,["node","--input-type=module","-e",code],safe,15,"auth")
        if result.returncode:
            raise RuntimeError(summary("auth",result,"dry-run"))
    print("Stage pinned real Clack confirmation contract passed; no credentials")
