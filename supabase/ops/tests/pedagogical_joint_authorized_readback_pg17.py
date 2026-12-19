"""Exercise the actual psql readback against a disposable PostgreSQL 17 DB."""
import os
from pathlib import Path
import re
import subprocess
import uuid

U = [str(uuid.UUID(int=i)) for i in range(60)]
READBACK = Path(__file__).with_name("pedagogical_joint_coordinated_authorized_readback.sql")
database = "joint_readback_" + uuid.uuid4().hex
if os.environ.get("PGDATABASE") != "setup_resolution_fixture":
    raise SystemExit("Run only in the disposable setup_resolution_fixture cluster")
def psql(*args, sql=None, db=database):
    return subprocess.run(
        ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-d", db, *args],
        input=sql, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )

def run(sql, db=database):
    r = psql(sql=sql, db=db)
    assert r.returncode == 0, r.stdout
    return r.stdout

def read(phase, expected, marker, ok=True, legacy=""):
    keys = dict(phase=phase, school=U[1], target_turma=U[2], peer_turma=U[3],
                subject=U[5], professor=U[7], anchor_ef_turma=U[4], ef_subject=U[6],
                expected_draft_rest_v2=expected, expected_draft_rest_md5=legacy)
    args = [item for key, value in keys.items() for item in ("-v", f"{key}={value}")]
    result = psql(*args, "-f", str(READBACK))
    assert (result.returncode == 0) == ok and marker in result.stdout, result.stdout
    if marker == "READBACK_PARTIAL":
        assert "READBACK_OK" not in result.stdout, result.stdout
    print(marker)
    return result.stdout

def change_and_restore(change, marker, baseline):
    run(change[0])
    read("after", baseline, marker, False)
    run(change[1])

def uid(n):
    return f"'{U[n]}'"

run(f'CREATE DATABASE "{database}"', "postgres")
try:
    run("""
    CREATE TABLE horario_versoes(id uuid, escola_id uuid, turma_id uuid, status text);
    CREATE TABLE horario_slots(id uuid, escola_id uuid, predecessor_id uuid, turno_id uuid,
      dia_semana int, inicio time, fim time, retired_at timestamptz, is_intervalo boolean);
    CREATE TABLE quadro_horarios(id uuid, escola_id uuid, turma_id uuid, versao_id uuid,
      slot_id uuid, disciplina_id uuid, professor_id uuid, sala_id uuid, aula_conjunta_turma_id uuid);
    """)
    for i, turma in [(9, 2), (10, 3), (11, 4), (12, 2)]:
        run(f"INSERT INTO horario_versoes VALUES({uid(i)},{uid(1)},{uid(turma)},'{ 'draft' if i == 12 else 'publicada' }')")
    for i, day, pred, retired in [(20,1,None,False),(21,2,None,False),(22,3,None,False),
                                 (23,2,None,True),(24,4,None,True),(25,4,24,False),
                                 (26,2,23,True),(27,2,26,False),(28,5,None,False)]:
        run(f"INSERT INTO horario_slots VALUES({uid(i)},{uid(1)},{uid(pred) if pred else 'NULL'},"
            f"{uid(13)},{day},'08:00','08:45',{'now()' if retired else 'NULL'},false)")
    def row(i, turma, version, slot, subject, teacher, room, anchor):
        values = [i,1,turma,version,slot,subject,teacher,room,anchor]
        run("INSERT INTO quadro_horarios VALUES("+",".join(uid(v) if v is not None else "NULL" for v in values)+")")
    for i, (member, peer) in enumerate([(20,20), (21,23), (22,22)]):
        row(30+i, 2, 9, member, 5, 7, 8, 3)
        row(33+i, 3, 10, peer, 5, 7, 8, None)
    row(36, 2, 9, 25, 6, 14, 8, 4)
    row(37, 4, 11, 24, 6, 14, 8, None)
    row(38, 2, 12, 28, 15, None, 8, None)
    baseline = re.search(r"DRAFT_REST_BASELINE=(v2:[0-9a-f]{32})",
                         read("before", "", "DRAFT_REST_BASELINE=")).group(1)
    read("after", baseline, "READBACK_OK")
    read("after", "", "READBACK_PARTIAL")
    read("after", "0"*32, "INVALID_DRAFT_BASELINE", False)
    read("after", "", "INVALID_DRAFT_BASELINE", False, "0"*32)
    change_and_restore((
        f"UPDATE horario_slots SET predecessor_id=NULL WHERE id={uid(27)}",
        f"UPDATE horario_slots SET predecessor_id={uid(26)} WHERE id={uid(27)}"
    ), "PEER_ANCHOR_READBACK_FAILED", baseline)  # an unrelated active twin exists
    change_and_restore((
        f"UPDATE horario_slots SET inicio='08:01' WHERE id={uid(26)}",
        f"UPDATE horario_slots SET inicio='08:00' WHERE id={uid(26)}"
    ), "PEER_ANCHOR_READBACK_FAILED", baseline)  # endpoint still clock-identical
    change_and_restore((
        f"UPDATE horario_slots SET predecessor_id={uid(26)} WHERE id={uid(23)}",
        f"UPDATE horario_slots SET predecessor_id=NULL WHERE id={uid(23)}"
    ), "PEER_ANCHOR_READBACK_FAILED", baseline)
    change_and_restore((
        f"UPDATE quadro_horarios SET aula_conjunta_turma_id={uid(2)} WHERE id={uid(37)}",
        f"UPDATE quadro_horarios SET aula_conjunta_turma_id=NULL WHERE id={uid(37)}"
    ), "EF_ANCHOR_READBACK_FAILED", baseline)
    change_and_restore((
        f"UPDATE quadro_horarios SET aula_conjunta_turma_id=NULL WHERE id={uid(36)}",
        f"UPDATE quadro_horarios SET aula_conjunta_turma_id={uid(4)} WHERE id={uid(36)}"
    ), "EF_MEMBER_READBACK_FAILED", baseline)
    for col, replacement, original in [("sala_id",15,8), ("professor_id",15,14), ("slot_id",28,25)]:
        change_and_restore((
            f"UPDATE quadro_horarios SET {col}={uid(replacement)} WHERE id={uid(36)}",
            f"UPDATE quadro_horarios SET {col}={uid(original)} WHERE id={uid(36)}"
        ), "EF_JOINT_NOT_ALIGNED", baseline)
    change_and_restore((
        f"UPDATE quadro_horarios SET sala_id=NULL,professor_id={uid(8)} WHERE id={uid(38)}",
        f"UPDATE quadro_horarios SET sala_id={uid(8)},professor_id=NULL WHERE id={uid(38)}"
    ), "DRAFT_REST_CHANGED", baseline)  # legacy concat_ws produced the same string
    run(f"DELETE FROM horario_versoes WHERE id={uid(12)}")
    read("after", baseline, "BASELINE_TARGET_DRAFT_MISSING", False)
    read("before", "", "DRAFT_REST_BASELINE=none")
    read("after", "none", "draft=confirmed_absent")
finally:
    run(f'DROP DATABASE "{database}"', "postgres")
