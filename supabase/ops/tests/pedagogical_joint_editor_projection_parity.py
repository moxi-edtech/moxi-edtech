"""Compare the same seeded disposable PG17 fixture before and after the candidate."""
import json
import os
import subprocess

BASE = "setup_resolution_warp_concurrency_fixture"
CANDIDATE = "setup_resolution_warp_profile_fixture"
SCHOOL = "a7000000-0000-4000-8000-000000000001"
TARGET = "a7000000-0000-4000-8000-000000000097"
YEAR = "a7000000-0000-4000-8000-000000000003"
OFFER = "a7000000-0000-4000-8000-000000000014"
TEACHER = "a7000000-0000-4000-8000-000000000100"
ROLES = (
    ("diretor", "07830000-0000-4000-8000-000000000201", "07830000-0000-4000-8000-000000000202"),
    ("diretor_pedagogico", "a7000000-0000-4000-8000-000000000020", "a7000000-0000-4000-8000-000000000098"),
)
assert os.environ.get("PGHOST") in ("localhost", "127.0.0.1"), "loopback fixture only"
assert os.environ.get("PGDATABASE") == BASE, "disposable fixture only"


def read(db, role, actor, session, fill_rooms_to=None, surface="both"):
    sql = "BEGIN; SET LOCAL statement_timeout='8s';\n"
    if fill_rooms_to is not None:
        sql += f"""INSERT INTO public.salas(id,escola_id,nome)
SELECT ('79700000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid, '{SCHOOL}', 'Warp room ' || i FROM generate_series(1, {fill_rooms_to} -
 (SELECT count(*)::int FROM public.salas WHERE escola_id='{SCHOOL}')) AS s(i);
"""
    sql += f"""SET LOCAL ROLE authenticated;
SET LOCAL "fixture.tenant"='{SCHOOL}';
SET LOCAL "fixture.live"='true';
SET LOCAL "fixture.role"='{role}';
SET LOCAL "fixture.actor"='{actor}';
SET LOCAL "request.jwt.claim.sub"='{actor}';
SET LOCAL "request.jwt.claim.role"='authenticated';
SELECT set_config('request.jwt.claims',jsonb_build_object('role','authenticated',
 'sub','{actor}','session_id','{session}')::text,true);
"""
    editor = f"public.pedagogical_timetable_editor_v1('{SCHOOL}','{TARGET}','{YEAR}')"
    preview = f"public.pedagogical_joint_coordinated_v1('{SCHOOL}','{TARGET}','{OFFER}','{TEACHER}')"
    expression = f"jsonb_build_object('editor',{editor},'preview',{preview})"
    sql += f"SELECT {preview if surface == 'preview' else editor if surface == 'editor' else expression};\nROLLBACK;\n"
    return subprocess.run(
        ["psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-d", db],
        input=sql, text=True, capture_output=True, timeout=12,
    )


for identity in ROLES:
    for rooms in (None, 500):
        a, b = (read(db, *identity, fill_rooms_to=rooms) for db in (BASE, CANDIDATE))
        assert a.returncode == b.returncode == 0, (a.stderr, b.stderr)
        old, new = (json.loads(x.stdout.strip().splitlines()[-1]) for x in (a, b))
        assert old == new, f"{identity[0]}: output changed at {rooms} rooms"
        assert len(old["preview"]["aulas_conjuntas"]) == 3 and old["preview"]["confirmation"]
        if rooms is not None:
            assert len(old["editor"]["rooms"]) == rooms
    for db in (BASE, CANDIDATE):
        for surface in ("editor", "preview"):
            refused = read(db, *identity, fill_rooms_to=501, surface=surface)
            assert refused.returncode != 0 and "PT409: HORARIO_EDITOR_INCOMPLETE" in refused.stderr, refused.stderr
    print(f"PASS {identity[0]}: exact editor/preview parity; 500 rooms accepted, 501 rejected")
