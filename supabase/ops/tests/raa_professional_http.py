"""Exercise professional candidate RPCs through real local GoTrue/PostgREST.

This is a reduced synthetic fixture, not hosted production parity. It does not
replay migrations, approve regulation, or enable PAP. Run each case on a fresh
local project (Supabase CLI 2.99.0, PostgreSQL 17); CI does this in separate jobs.
"""
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile
import time
from urllib import error, request
from urllib.parse import urlparse
import uuid


TESTS = Path(__file__).resolve().parent
CANDIDATES = TESTS.parents[1] / "migration_candidates"
FIXTURES = {
    "raa_assessment_model_defaults_v1.sql",
    "raa_documentary_ratification_publication_v1.sql",
    "raa_offering_model_inheritance_v1.sql",
    "raa_professional_assessment_v1.sql",
    "raa_professional_model_execution_v1.sql",
}
LOOPBACK = {"127.0.0.1", "localhost", "::1"}
SCHOOL = "00000000-0000-4000-8000-000000000010"
OTHER = "00000000-0000-4000-8000-000000000099"
STAGE = {"p_escola": SCHOOL, "p_matricula": "00000000-0000-4000-8000-000000000085",
         "p_td": "00000000-0000-4000-8000-000000000081",
         "p_periodo": "00000000-0000-4000-8000-000000000053"}
PAP = {"p_escola": SCHOOL, "p_matricula": "00000000-0000-4000-8000-000000000080"}


def fixture_copy(name, directory):
    """Adapt only fixture bootstrap; every candidate is installed unmodified."""
    assert name in FIXTURES, name
    dest = directory / name
    if dest.exists():
        return dest
    lines = []
    for line in (TESTS / name).read_text().splitlines():
        if line.startswith(r"\ir "):
            path = line[4:]
            if path.startswith("../../migration_candidates/"):
                include = CANDIDATES / Path(path).name
                assert include.is_file(), include
            else:
                include = fixture_copy(path, directory)
            line = rf"\i '{include}'"
        elif line.startswith("CREATE SCHEMA auth;"):
            line = "CREATE SCHEMA internal;"
        elif line.startswith(("CREATE ROLE anon NOLOGIN;", "CREATE FUNCTION auth.uid()")):
            # Use Supabase roles and its auth.uid() definition unmodified.
            continue
        elif line.startswith("CREATE TABLE storage.buckets("):
            continue
        elif line.startswith("CREATE TABLE storage.objects("):
            # Compatibility with storage versions that omit this fixture field.
            line = "ALTER TABLE storage.objects ADD COLUMN IF NOT EXISTS is_delete_marker boolean DEFAULT false;"
        elif line.startswith("INSERT INTO storage.buckets VALUES "):
            line = line.replace("storage.buckets VALUES ('archive-retention',", "storage.buckets(id,name,allowed_mime_types) VALUES ('archive-retention','archive-retention',")
        elif line.startswith("INSERT INTO storage.objects VALUES "):
            line = line.replace("storage.objects VALUES", "storage.objects(id,bucket_id,name,version,metadata,is_delete_marker) VALUES")
        # Only the SQL-preamble tests set the claim through their private psql connection.
        # HTTP calls below always authenticate with independently issued GoTrue tokens.
        lines.append(line.replace("'fixture.actor'", "'request.jwt.claim.sub'"))
    dest.write_text("\n".join(lines) + "\n")
    return dest


def inline_psql_includes(source):
    """Resolve prepared fixture includes before piping into the DB container."""
    content = []
    for line in source.read_text().splitlines():
        if line.startswith(r"\i '") and line.endswith("'"):
            content.append(inline_psql_includes(Path(line[4:-1])))
        else:
            content.append(line)
    return "\n".join(content) + "\n"


class Harness:
    def __init__(self):
        assert os.environ.get("RAA_SYNTHETIC_LOCAL_FIXTURE") == "1"
        assert Path("supabase/config.toml").is_file(), "Run from a new disposable Supabase CLI project"
        state = json.loads(subprocess.check_output(["supabase", "status", "-o", "json"], text=True))
        self.base, db = state["API_URL"], state["DB_URL"]
        for location in (self.base, db):
            assert urlparse(location).hostname in LOOPBACK, "Only loopback services are permitted"
        self.anon, self.service = state["ANON_KEY"], state["SERVICE_ROLE_KEY"]
        self.psql = ["psql", db, "-X", "-v", "ON_ERROR_STOP=1"]
        self.fixture_owner_psql = None
        # Refuse to touch populated databases even if configured at a loopback host.
        assert self.sql("SELECT current_setting('server_version_num')::int BETWEEN 170000 AND 179999"
                        " AND to_regclass('public.escolas') IS NULL"
                        " AND to_regclass('public.matriculas') IS NULL"
                        " AND to_regclass('public.escola_users') IS NULL"
                        " AND NOT EXISTS (SELECT 1 FROM auth.users)") == "t"

    def sql(self, statement):
        cmd = self.fixture_owner_psql or self.psql
        return subprocess.check_output(cmd + ["-At", "-c", statement], text=True).strip()

    def load(self, contract):
        source = {"stage": "raa_professional_model_execution_v1.sql",
                  "pap-project": "raa_professional_assessment_v1.sql"}[contract]
        # Reduced fixture tenant selector: only signed app_metadata sets tenant;
        # roles remain exact school memberships read from the DB on every call.
        tenant = """CREATE OR REPLACE FUNCTION public.current_tenant_escola_id() RETURNS uuid
                  LANGUAGE sql STABLE AS $$ SELECT nullif(auth.jwt()->'app_metadata'->>'escola_id','')::uuid $$;
                  NOTIFY pgrst,'reload schema';"""
        with tempfile.TemporaryDirectory(prefix="raa-professional-fixture-") as d:
            prepared = fixture_copy(source, Path(d))
            if contract == "pap-project":
                # Existing hosted-test pattern: local postgres is not the owner
                # of storage.objects. Only fixture installation uses the local
                # maintenance owner; application requests never use this role.
                container = "supabase_db_raa-professional-http"
                assert Path.cwd().name == "raa-professional-http"
                name = subprocess.check_output(
                    ["docker", "inspect", "--format", "{{.Name}}", container], text=True
                ).strip()
                assert name == "/" + container
                self.fixture_owner_psql = ["docker", "exec", "-i", container, "sh", "-ec",
                    'export PGPASSWORD="${POSTGRES_PASSWORD:?disposable password missing}"; '
                    'exec psql -w -U supabase_admin -d postgres -X -v ON_ERROR_STOP=1 "$@"', "fixture-owner"]
                subprocess.run(self.fixture_owner_psql,
                               input=inline_psql_includes(prepared) + tenant, text=True, check=True)
            else:
                subprocess.run(self.psql + ["-f", str(prepared)], check=True)
                self.sql(tenant)

    def http(self, path, token, body=None, *, method="POST", key=None):
        req = request.Request(self.base + path, data=None if body is None else json.dumps(body).encode(),
                              method=method, headers={"apikey": key or self.anon,
                              "Authorization": "Bearer " + token, "Content-Type": "application/json"})
        try:
            with request.urlopen(req, timeout=20) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else None
        except error.HTTPError as exc:
            raw = exc.read()
            return exc.code, json.loads(raw) if raw else None

    @staticmethod
    def ok(result):
        code, payload = result
        assert 200 <= code < 300, (code, payload)
        return payload

    @staticmethod
    def deny(result, sqlstate=None):
        code, payload = result
        assert code in {400, 401, 403, 404, 409}, (code, payload)
        if sqlstate:
            assert isinstance(payload, dict) and payload.get("code") == sqlstate, (code, payload)
        return payload

    def login(self, role, school, *, membership=True):
        assert role in {"diretor", "admin_financeiro", "professor"}
        assert school in {SCHOOL, OTHER}
        email = "raa-professional-" + uuid.uuid4().hex + "@example.invalid"
        password = secrets.token_urlsafe(36) + "Aa!1"
        actor = self.ok(self.http("/auth/v1/admin/users", self.service, {
            "email": email, "password": password, "email_confirm": True,
            "app_metadata": {"escola_id": school}
        }, key=self.service))
        uid = str(uuid.UUID((actor.get("user") or actor)["id"]))
        if membership:
            self.sql(f"INSERT INTO public.escola_users VALUES ('{school}','{uid}','{role}')")
        response = self.ok(self.http("/auth/v1/token?grant_type=password", self.anon,
                                     {"email": email, "password": password}))
        jwt = response["access_token"]
        assert len(jwt.split(".")) == 3 and response["user"]["id"] == uid
        assert self.ok(self.http("/auth/v1/user", jwt, method="GET"))["id"] == uid
        assert self.sql(f"SELECT count(*) FROM auth.sessions WHERE user_id='{uid}'") == "1"
        return uid, jwt

    def rpc(self, name, jwt, args, **kwargs):
        return self.http("/rest/v1/rpc/" + name, jwt, args, **kwargs)

    def wait_for_rpc(self, name, jwt, args):
        for _ in range(30):
            result = self.rpc(name, jwt, args)
            if result[0] != 404 or (result[1] or {}).get("code") != "PGRST202":
                return result
            time.sleep(1)
        raise AssertionError(("RPC never appeared in PostgREST schema cache", name, result))

    def revoke(self, uid, jwt, name, args):
        self.sql(f"DELETE FROM public.escola_users WHERE escola_id='{SCHOOL}' AND user_id='{uid}'")
        assert self.ok(self.http("/auth/v1/user", jwt, method="GET"))["id"] == uid
        self.deny(self.rpc(name, jwt, args), "42501")


def run_stage(h, owner, jwt, excluded):
    rpc = "raa_prepare_stage_v1"
    existing = dict(STAGE, p_td="00000000-0000-4000-8000-000000000080")
    blocked = h.deny(h.wait_for_rpc(rpc, jwt, existing), "23514")
    assert blocked["message"] == "RAA_STAGE_ACTIVATION_PENDING"
    for other in excluded:
        h.deny(h.rpc(rpc, other, existing), "42501")
    h.deny(h.rpc(rpc, jwt, dict(existing, p_escola=OTHER)), "42501")
    h.deny(h.rpc(rpc, h.anon, existing))
    h.deny(h.rpc(rpc, h.service, existing, key=h.service))
    # Explicit isolated activation rehearsal. The fresh stack is destroyed
    # afterwards; do not apply this constraint removal to hosted environments.
    h.sql("""ALTER TABLE public.modelos_avaliacao DROP CONSTRAINT raa_typed_model_default_activation_gate_v1;
       INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,curso_matriz_id,periodos_ativos)
       VALUES('00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000010',
              '00000000-0000-4000-8000-000000000052','00000000-0000-4000-8000-000000000071',ARRAY[1]);
       UPDATE public.modelos_avaliacao
           SET componentes='[{"code":"DESEMPENHO","peso":60},{"code":"RELATORIO","peso":40}]'
       WHERE id='00000000-0000-4000-8000-000000000031';
       """)
    contract = {"p_escola": SCHOOL, "p_curso": None, "p_tipo": "estagio",
                "p_modelo": "00000000-0000-4000-8000-000000000031"}
    # Typed default's exact SQL signature comes from the candidate.
    h.ok(h.rpc("raa_set_model_default_v1", jwt, contract))
    assert h.ok(h.rpc(rpc, jwt, existing))["code"] == "RAA_STAGE_REVIEW_EXISTING_EVIDENCE"
    h.deny(h.rpc(rpc, jwt, dict(STAGE, p_periodo=OTHER)), "23514")
    first = h.ok(h.rpc(rpc, jwt, STAGE))
    again = h.ok(h.rpc(rpc, jwt, STAGE))
    assert first["instrumentos_criados"] == 2 and first["vinculo_regularizado"] is True
    assert again["instrumentos_criados"] == 0 and again["vinculo_regularizado"] is False
    assert h.sql("SELECT string_agg(tipo, ',' ORDER BY tipo) FROM public.avaliacoes"
                 f" WHERE turma_disciplina_id='{STAGE['p_td']}'") == "DESEMPENHO,RELATORIO"
    assert h.sql("SELECT count(*) FROM public.avaliacoes"
                 f" WHERE turma_disciplina_id='{existing['p_td']}' AND tipo='MAC'") == "1"
    h.revoke(owner, jwt, rpc, STAGE)
    print("RAA_REAL_GOTRUE_JWT_STAGE_PASSED: activation fence, role and scope, exact instruments, retained MAC, retry and revocation.")


def run_pap_project(h, owner, jwt, excluded):
    rpc = "raa_professional_balcao_status_v1"
    payload = h.ok(h.wait_for_rpc(rpc, jwt, PAP))
    by_type = {item["tipo"]: item for item in payload["componentes"]}
    assert by_type["estagio"]["estado"] == "registos_disponiveis"
    assert by_type["estagio"]["notas_registadas"] == 1  # a zero is evidence
    assert by_type["projeto"]["estado"] == "sem_vinculo"
    assert payload["autoriza_conclusao"] is False and payload["vinculos_por_reconciliar"] == 1
    assert payload["pap"]["estado"] == "aguarda_activacao"
    assert payload["pap"]["activacao_bloqueada"] is True and payload["pap"]["nota"] is None
    assert not ({"pap_acta", "archive_object_id", "object_key", "jury"} & payload["pap"].keys())
    # Bind only the synthetic Projecto component to the published matrix and
    # write its fixture evidence independently from Estágio. The application
    # still uses the real signed reader and must not infer a conclusion.
    h.sql("""INSERT INTO public.turma_disciplinas (id,escola_id,turma_id,curso_matriz_id,avaliacao_disciplina_id)
        VALUES ('00000000-0000-4000-8000-000000000083','00000000-0000-4000-8000-000000000010',
                '00000000-0000-4000-8000-000000000081','00000000-0000-4000-8000-000000000048',
                '00000000-0000-4000-8000-000000000049');
      INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,ano_letivo,nota_max)
        VALUES ('00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-000000000010',
                '00000000-0000-4000-8000-000000000083',2026,20);
      INSERT INTO public.notas(id,escola_id,avaliacao_id,matricula_id,valor,is_isento)
        VALUES ('00000000-0000-4000-8000-000000000085','00000000-0000-4000-8000-000000000010',
                '00000000-0000-4000-8000-000000000084','00000000-0000-4000-8000-000000000080',15,false);
      """)
    complete = h.ok(h.rpc(rpc, jwt, PAP))
    resolved = {item["tipo"]: item for item in complete["componentes"]}
    assert resolved["projeto"]["turma_disciplina_id"] == "00000000-0000-4000-8000-000000000083"
    assert resolved["projeto"]["matriz_id"] == "00000000-0000-4000-8000-000000000048"
    assert resolved["projeto"]["disciplina_id"] == "00000000-0000-4000-8000-000000000049"
    assert resolved["projeto"]["estado"] == "registos_disponiveis"
    assert resolved["projeto"]["notas_registadas"] == 1
    assert resolved["estagio"] == by_type["estagio"]
    assert complete["vinculos_por_reconciliar"] == 0 and complete["autoriza_conclusao"] is False
    assert complete["pap"] == payload["pap"]
    for other in excluded:
        h.deny(h.rpc(rpc, other, PAP), "42501")
    h.deny(h.rpc(rpc, jwt, dict(PAP, p_escola=OTHER)), "42501")
    h.deny(h.rpc(rpc, jwt, dict(PAP, p_matricula=OTHER)), "23514")
    h.deny(h.rpc(rpc, h.anon, PAP))
    h.deny(h.rpc(rpc, h.service, PAP, key=h.service))
    h.deny(h.rpc("raa_publish_pap_act_v1", jwt, {}), "PGRST202")
    assert h.sql("""SELECT bool_and(NOT has_function_privilege(r.rol,
         'internal.raa_publish_pap_act_v1(uuid,uuid,uuid,uuid,text,text,text,date,text,numeric)', 'EXECUTE'))
         FROM (VALUES ('anon'),('authenticated'),('service_role')) AS r(rol)""") == "t"
    assert h.ok(h.http("/rest/v1/exame_sessoes?select=id&tipo=eq.pap", jwt, method="GET")) == []
    assert h.sql("SELECT count(*) FROM public.exame_resultados WHERE alvo_pap") == "0"
    h.revoke(owner, jwt, rpc, PAP)
    print("RAA_REAL_GOTRUE_JWT_PAP_PROJECT_PASSED: stage zero, missing/linked project readback, protected PAP, exact roles and revocation.")


if __name__ == "__main__":
    mode = sys.argv[1]
    h = Harness()
    h.load(mode)
    owner, token = h.login("diretor", SCHOOL)
    excluded = [h.login("diretor", OTHER)[1], h.login("admin_financeiro", SCHOOL)[1],
                h.login("professor", SCHOOL)[1], h.login("diretor", SCHOOL, membership=False)[1]]
    {"stage": run_stage, "pap-project": run_pap_project}[mode](h, owner, token, excluded)
