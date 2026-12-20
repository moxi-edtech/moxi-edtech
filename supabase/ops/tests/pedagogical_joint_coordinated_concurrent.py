"""Apply/apply race through the public writer in a disposable PG17 clone."""
import json
import os
from pathlib import Path
import re
import selectors
import subprocess
import tempfile
import time

DB = "setup_resolution_warp_concurrency_fixture"
assert os.environ.get("PGDATABASE") == DB, "disposable fixture only"
PSQL = ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"]
SCHOOL = "a7000000-0000-4000-8000-000000000001"
TARGET = "a7000000-0000-4000-8000-000000000097"
YEAR = "a7000000-0000-4000-8000-000000000003"
ANCHOR = "a7000000-0000-4000-8000-000000000096"
PEER = "07830000-0000-4000-8000-000000000001"
OFFER = "a7000000-0000-4000-8000-000000000014"
SUBJECT = "a7000000-0000-4000-8000-000000000013"
TEACHER = "a7000000-0000-4000-8000-000000000100"
SLOTS = {f"07830000-0000-4000-8000-{slot:012d}" for slot in (31, 32, 35)}
UNRELATED = "07830000-0000-4000-8000-000000000039"

DP = ("a7000000-0000-4000-8000-000000000020",
      "a7000000-0000-4000-8000-000000000098", "diretor_pedagogico")
DG = ("07830000-0000-4000-8000-000000000201",
      "07830000-0000-4000-8000-000000000202", "diretor")


def auth(identity, tenant=SCHOOL, db_role="authenticated", live=True):
    actor, session, role = identity
    return f"""SET ROLE {db_role};
SET "fixture.actor" = '{actor}';
SET "fixture.tenant" = '{tenant}';
SET "fixture.live" = '{str(live).lower()}';
SET "fixture.role" = '{role}';
SET "request.jwt.claim.sub" = '{actor}';
SET "request.jwt.claim.role" = '{db_role}';
SELECT set_config('request.jwt.claims',jsonb_build_object(
  'role','{db_role}','sub','{actor}','session_id',NULLIF('{session}',''))::text,false);
"""


def rpc(token=None):
    if token is not None:
        assert re.fullmatch(r"[a-f0-9]{32}", token)
    confirmation = "NULL" if token is None else f"'{token}'"
    return (
        f"public.pedagogical_joint_coordinated_v1('{SCHOOL}','{TARGET}',"
        f"'{OFFER}','{TEACHER}',{confirmation})"
    )


def run(statement):
    return subprocess.run(
        PSQL, input="SET statement_timeout='8s';\n" + statement,
        text=True, capture_output=True, timeout=12,
    )


def ok(statement):
    result = run(statement)
    assert result.returncode == 0, result.stderr
    return result.stdout.strip().splitlines()[-1]


assert ok("SELECT current_database();") == DB

# Exercise the real GoTrue-row guard in this clone, not fixture.live.
# Read only the isolated function + grants; no historical migration replay.
guard_name = "20280126000300_school_staff_session_guard.sql"
roots = [*Path(__file__).resolve().parents, Path.cwd()]
guard_source = next(p for root in roots if (p := root / "supabase" / "migrations" / guard_name).is_file())
guard, marker, _ = guard_source.read_text().partition("-- Extend the existing middleware authority")
assert marker, "expected isolated session guard section"
assert ok("""
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
                       ADD COLUMN IF NOT EXISTS banned_until timestamptz;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $jwt$
 SELECT coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)
$jwt$;
""" + guard + "\nSELECT 'session guard installed';") == "session guard installed"


def snapshot():
    # An independent observer inspects persisted state only; it bypasses no app writer.
    return json.loads(ok(f"""SELECT jsonb_build_object(
    'versions', (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.id),'[]') FROM public.horario_versoes v WHERE escola_id='{SCHOOL}'),
    'quadro', (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]') FROM public.quadro_horarios q WHERE escola_id='{SCHOOL}'),
    'canonical', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.turma_id,t.curso_matriz_id),'[]') FROM public.turma_disciplinas t WHERE escola_id='{SCHOOL}'),
    'links', (SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.turma_id,t.disciplina_id,t.professor_id),'[]') FROM public.turma_disciplinas_professores t WHERE escola_id='{SCHOOL}'));"""))


def preview(identity):
    return json.loads(ok(auth(identity) + f"SELECT {rpc()};"))


def rejected(identity, token):
    result = run(auth(identity) + f"SELECT 'WARP_LOSER:' || pg_backend_pid();\nSELECT {rpc(token)};")
    assert result.returncode != 0 and "PT409: JOINT_REPAIR_STALE" in result.stderr, result.stderr
    return result


before = snapshot()
dp_plan, dg_plan = preview(DP), preview(DG)
dp_token, dg_token = dp_plan.pop("confirmation"), dg_plan.pop("confirmation")
assert dp_plan == dg_plan and dp_token != dg_token
assert snapshot() == before, "own previews must not write"

# Fresh database connections exercise denial at the public coordinator.
# These are synthetic fixture identities; no production credentials are used.
def assert_denied(label, identity, token, prepare="", **context):
    result = run("BEGIN;\n" + prepare + "\n" + auth(identity, **context) + f"SELECT {rpc(token)};\nROLLBACK;")
    assert result.returncode != 0 and "42501:" in result.stderr, (
        label, result.returncode, result.stderr,
    )
    assert snapshot() == before, f"{label}: denial changed persisted state"


SECRETARIA = ("07830000-0000-4000-8000-000000000203",
              "07830000-0000-4000-8000-000000000204", "secretaria")
PROFESSOR = ("a7000000-0000-4000-8000-000000000080",
             "07830000-0000-4000-8000-000000000205", "professor")
OTHER_TENANT = "a7000000-0000-4000-8000-000000000002"
for role, token in [(DP, dp_token), (DG, dg_token)]:
    for endpoint_token in (None, token):
        assert_denied("different current tenant", role, endpoint_token, tenant=OTHER_TENANT)
        assert_denied("no current session", (role[0], "", role[2]), endpoint_token)
        other = DG if role == DP else DP
        assert_denied("session belongs to another actor",
                      (role[0], other[1], role[2]), endpoint_token)
        assert_denied("expired session", role, endpoint_token,
                      prepare=f"UPDATE auth.sessions SET not_after=now()-interval '1 min' WHERE id='{role[1]}';")
        assert_denied("revoked session", role, endpoint_token,
                      prepare=f"DELETE FROM auth.sessions WHERE id='{role[1]}';")
        assert_denied("anonymous role", role, endpoint_token, db_role="anon")
        assert_denied("teacher without academic operation authority", PROFESSOR, endpoint_token)
        assert_denied("secretary without academic operation authority", SECRETARIA, endpoint_token)
print("PASS: negative role, tenant, and missing-session preview/apply matrix; no changes")



def read_marker(stream, prefix, timeout):
    # Read one complete marked line with an overall deadline and no fixed sleep.
    import time
    deadline = time.monotonic() + timeout
    pending = b""
    with selectors.DefaultSelector() as sel:
        sel.register(stream, selectors.EVENT_READ)
        while sel.select(max(0, deadline - time.monotonic())):
            chunk = os.read(stream.fileno(), 65536)
            assert chunk, "worker exited before barrier"
            pending += chunk
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                if line.startswith(prefix):
                    return json.loads(line[len(prefix):])
    raise AssertionError("winner timed out before the apply barrier")


with tempfile.TemporaryFile() as errors, subprocess.Popen(
    PSQL, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=errors,
) as winner:
    try:
        winner.stdin.write((auth(DP) + f"""
BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL statement_timeout='8s';
SET LOCAL idle_in_transaction_session_timeout='30s';
SELECT 'WARP_APPLIED:' || jsonb_build_object('backend', pg_backend_pid(), 'result', {rpc(dp_token)})::text;
""").encode())
        winner.stdin.flush()
        info = read_marker(winner.stdout, b"WARP_APPLIED:", 12)
        repaired = info["result"]
        assert repaired["joint_slots"] == 3
        # While winner remains uncommitted the same admissible request is attempted by DG;
        # its own token was proven valid for its identity and the same initial state.
        assert ok(f"SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND granted AND pid={int(info['backend'])});") == "t"
        concurrent_read = preview(DG)
        assert concurrent_read.pop("confirmation") == dg_token
        assert concurrent_read == dg_plan, "preview observed uncommitted publication"
        failure = rejected(DG, dg_token)
        loser_pid = next(int(line.split(":", 1)[1]) for line in failure.stdout.splitlines()
                         if line.startswith("WARP_LOSER:"))
        assert loser_pid != info["backend"], "race requires distinct backends"
        # The independent editor has a fresh working revision and valid payload;
        # the writer must refuse it while the coordinator owns the school lock.
        editor = f"public.pedagogical_timetable_editor_v1('{SCHOOL}','{TARGET}','{YEAR}')"
        losing_publication = auth(DP) + f"""WITH board AS (SELECT {editor} AS v)
          SELECT public.upsert_quadro_horarios_versao_atomic(
           '{SCHOOL}','{TARGET}','{YEAR}',v->>'revision',v->'items',true) FROM board;"""
        losing_assignment = auth(DP) + f"""SELECT mode FROM public.assign_professor_turma_disciplina_atomic(
          '{SCHOOL}','{TARGET}','{OFFER}','{TEACHER}',NULL,NULL);"""
        elapsed = {}
        for name, request, code in (
            ("publication", losing_publication, "HORARIO_RETRY"),
            ("assignment", losing_assignment, "TEACHER_ASSIGNMENT_BUSY"),
        ):
            started = time.monotonic()
            rejection = run(request)
            elapsed[name] = round((time.monotonic() - started) * 1000, 1)
            assert rejection.returncode != 0 and "PT409: " + code in rejection.stderr, rejection.stderr
            assert snapshot() == before, f"contended {name} altered state"
        print("PASS: coordinated apply excludes publication and assignment; rejection round-trip ms " + json.dumps(elapsed))
        assert snapshot() == before, "loser or uncommitted winner leaked a partial write"
        winner.stdin.write(b"COMMIT;\n\\q\n")
        winner.stdin.flush()
        assert winner.wait(timeout=12) == 0, "winner failed at commit"
    except Exception:
        if winner.poll() is None:
            winner.kill()
        winner.wait(timeout=5)
        errors.seek(0)
        print(errors.read().decode(errors="replace"))
        raise

after = snapshot()
official_before = {v["turma_id"]: v["id"] for v in before["versions"]
                   if v["status"] == "publicada" and v["turma_id"] in {ANCHOR, TARGET, PEER}}
draft_before = next(v["id"] for v in before["versions"]
                    if v["status"] == "draft" and v["turma_id"] == TARGET)
assert set(official_before) == {ANCHOR, TARGET, PEER}
new_officials = [v for v in after["versions"]
                 if v["status"] == "publicada" and v["turma_id"] in {ANCHOR, TARGET, PEER}]
assert len(new_officials) == 3
official_after = {v["turma_id"]: v["id"] for v in new_officials}
assert official_after == {ANCHOR: official_before[ANCHOR], **repaired["published"]}
assert len(after["versions"]) == len(before["versions"]) + 2, "duplicate official publications"
old_ids = {official_before[TARGET], official_before[PEER]}
assert {v["id"] for v in after["versions"] if v["id"] in old_ids and v["status"] == "arquivada"} == old_ids
assert [q for q in before["quadro"] if q["versao_id"] in old_ids] == [
    q for q in after["quadro"] if q["versao_id"] in old_ids
], "archived occurrences rewritten"
target_rows = [q for q in after["quadro"] if q["versao_id"] == official_after[TARGET]]
joint = [q for q in target_rows if q["professor_id"] == TEACHER
         and q["disciplina_id"] == SUBJECT and q["aula_conjunta_turma_id"] == ANCHOR]
assert len(joint) == 3 and {q["slot_id"] for q in joint} == SLOTS
assert [q for q in before["quadro"] if q["versao_id"] == official_before[ANCHOR]] == [
    q for q in after["quadro"] if q["versao_id"] == official_before[ANCHOR]
], "anchor official rewritten"
ef = "07830000-0000-4000-8000-000000000013"
previous_ef_slot = "07830000-0000-4000-8000-000000000035"
assert any(
    q["disciplina_id"] == ef and q["slot_id"] != previous_ef_slot
    and q["aula_conjunta_turma_id"] == PEER and q["professor_id"] is not None
    and any(peer["versao_id"] == official_after[PEER]
            and peer["disciplina_id"] == ef and peer["slot_id"] == q["slot_id"]
            and peer["professor_id"] == q["professor_id"] for peer in after["quadro"])
    for q in target_rows
), "existing shared physical education was not preserved"
assert all(q["slot_id"] != UNRELATED for q in target_rows), "draft edit leaked to official"
assert any(v["id"] == draft_before and v["status"] == "draft" for v in after["versions"])
before_draft = [q for q in before["quadro"] if q["versao_id"] == draft_before
                and q["slot_id"] == UNRELATED]
assert len(before_draft) == 1 and before_draft == [
    q for q in after["quadro"] if q["versao_id"] == draft_before and q["slot_id"] == UNRELATED
], "unrelated draft edit changed"
assert len([t for t in after["canonical"] if t["turma_id"] == TARGET
            and t["curso_matriz_id"] == OFFER and t["professor_id"] == TEACHER]) == 1
assert len([t for t in after["links"] if t["turma_id"] == TARGET
            and t["disciplina_id"] == SUBJECT and t["professor_id"] == TEACHER]) == 1

rejected(DG, dg_token)  # no contention now; the preview is obsolete
assert snapshot() == after, "retry with stale confirmation modified persisted state"
print("PASS: independent DP/DG apply race, one writer commits, no partial state, stale retry rejected")
