#!/usr/bin/env python3
"""Operator-only runner for the approved production manifest.
Uses a genuine Supabase access token, never a service role or fabricated claims.
Dry-run by default; apply one reviewed class at a time. No automatic retries.
"""
import argparse
import getpass
import json
import os
import sys
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

BASE = "https://wjtifcpxxxotsbmvbgoq.supabase.co"
PLAN = json.loads(r'''{"zinga":[{"expected":"717d8803-d1e9-4ce8-b0d0-54e30c21656d","turmas":3},{"expected":"74036054-e57e-416b-ba9a-219fc0a52733","turmas":3},{"expected":"e1159a1b-5ac9-4a9a-9782-1840803fdb19","turmas":2},{"expected":"3e015bc6-3bf8-46ca-9121-bd53696c19c3","turmas":4},{"expected":"bc31036b-d5d1-4053-b4cd-68814f77d67f","turmas":3},{"expected":"c2726651-ac27-4547-a425-47f1e16cba63","turmas":1},{"expected":"e01d369c-2683-4708-9f0c-fbfe9e878a12","turmas":2},{"expected":"95c384c0-b674-4f6a-86c0-62364c4fba81","turmas":4},{"expected":"70067968-8d99-4f99-8297-ee59165906d2","turmas":2}],"klasse":[{"expected":"dd6bd117-4ba2-4211-9fa7-3fa0325e925a","turmas":1},{"expected":"755abbde-8dd2-4c21-8bc4-d0546467f231","turmas":1},{"expected":"c1b1ebce-5c4b-4538-b95b-bf5cc2cbd6d5","turmas":1},{"expected":"450e5e4b-988f-4ae8-be2f-1186cb9f9e12","turmas":1},{"expected":"0afc5b3f-0a7e-49e7-8e81-afb55a33c134","turmas":1},{"expected":"7e7b6b1b-3754-4c51-9739-2402aa3309e5","turmas":1},{"expected":"fb1e8f29-538e-4743-b262-4ab2628619a7","turmas":1},{"expected":"30069840-7193-4666-8565-8cfc30a2e487","turmas":1},{"expected":"4f12d358-d3aa-42d6-ad3c-2dc7764ce7bc","turmas":1},{"expected":"6960aed5-6ec9-4f51-b4b6-399ff31a30e4","turmas":1},{"expected":"8af30005-2b04-4ac2-b266-1e6135c6374b","turmas":1},{"expected":"9d358147-13e5-4cbd-bb06-0721af6bf3bb","turmas":1},{"expected":"82a56ba2-82c5-46e8-9ff6-eaf0687983ea","turmas":1},{"expected":"f9a32888-ad5f-4c84-b756-a07ba974eb91","turmas":1},{"expected":"34e410d5-3343-4468-b0f6-d9c971155630","turmas":1}]}''')
p = argparse.ArgumentParser(description=__doc__)
p.add_argument("--school", required=True, choices=PLAN)
p.add_argument("--expected", help="Limit operation to one approved curriculum version")
p.add_argument("--apply", action="store_true")
p.add_argument("--token", action="store_true", help="Prompt locally for your own signed access token instead of password login")
args = p.parse_args()
plan = [x for x in PLAN[args.school] if not args.expected or x["expected"] == args.expected]
if not plan:
    sys.exit("Versão não aprovada.")
print(f"{args.school}: {len(plan)} classes, {sum(x['turmas'] for x in plan)} turmas")
for x in plan:
    print(x["expected"], x["turmas"])
if not args.apply:
    sys.exit(0)
if input("Digite APLICAR para confirmar o escopo: ") != "APLICAR":
    sys.exit("Cancelado.")
key = os.environ.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY") or os.environ.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or getpass.getpass("Chave publishable/anon do projecto: ")
if not key or key.startswith("sb_secret_"):
    sys.exit("Use exclusivamente a chave pública.")
# Prevent accidental use of a legacy service_role JWT as an API key.
if key.count(".") == 2:
    import base64
    try:
        part = key.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        if claims.get("role") != "anon":
            sys.exit("Use exclusivamente a chave anon.")
    except (ValueError, UnicodeError):
        sys.exit("Chave inválida.")
elif not key.startswith("sb_publishable_"):
    sys.exit("Chave pública inválida.")

def call(path, data, access=None):
    headers = {"apikey": key, "Content-Type": "application/json"}
    if access:
        headers["Authorization"] = "Bearer " + access
    req = Request(BASE + path, data=json.dumps(data).encode(), headers=headers, method="POST")
    try:
        with urlopen(req, timeout=60) as res:
            return res.status, json.loads(res.read())
    except HTTPError as e:
        try:
            err = json.loads(e.read())
            return e.code, {"code": err.get("code"), "message": err.get("message") or err.get("msg")}
        except ValueError:
            return e.code, {"message": "HTTP error"}
    except (URLError, TimeoutError):
        sys.exit("Resposta indeterminada. Verifique o estado publicado antes de tentar novamente.")

if args.token:
    token = getpass.getpass("Seu próprio access token autenticado (não envie no chat): ")
else:
    email = input("E-mail do administrador da escola: ").strip()
    password = getpass.getpass("Senha: ")
    status, auth = call("/auth/v1/token?grant_type=password", {"email": email, "password": password})
    del password
    if status != 200 or not auth.get("access_token"):
        sys.exit("Autenticação não concluída. Não houve transição.")
    token = auth["access_token"]
    del auth
if not token:
    sys.exit("Sessão ausente.")
for entry in plan:
    status, result = call("/rest/v1/rpc/curriculo_language_reconcile_approved_v1", {"p_expected": entry["expected"]}, token)
    if status != 200 or result.get("ok") is not True:
        print(json.dumps({"expected": entry["expected"], "status": status, "error": result}, ensure_ascii=False))
        sys.exit("Operação interrompida. Revalidar esta versão antes de retomar; não repetir automaticamente.")
    print(json.dumps({"expected": entry["expected"], "published": result.get("curriculum_id"), "remapped_offers": result.get("remapped_offers"), "published_timetables": result.get("published_timetables"), "updated_drafts": result.get("updated_drafts")}, ensure_ascii=False), flush=True)
print("Execução concluída para o escopo seleccionado. Confirmar auditoria e preservação de evidências no banco.")
