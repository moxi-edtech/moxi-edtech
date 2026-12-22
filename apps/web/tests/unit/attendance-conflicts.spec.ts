import assert from "node:assert/strict";
import test from "node:test";
import { attendanceConflictMessage } from "../../src/lib/professor/attendance-conflicts";

test("deterministic attendance conflicts supply a user review instead of technical SQLSTATE text",()=>{
  for(const reason of ["ATTENDANCE_PERIOD_INVALID","ATTENDANCE_PERIOD_CHANGED","ATTENDANCE_PERIOD_CLOSED","ATTENDANCE_ROSTER_CHANGED","ATTENDANCE_VERSION_CONFLICT","ATTENDANCE_MUTATION_CONFLICT","ATTENDANCE_OFFERING_AMBIGUOUS","ATTENDANCE_LESSON_AMBIGUOUS","ATTENDANCE_WRITE_INCOMPLETE"]){
    const message=attendanceConflictMessage(reason);
    assert.ok(message);
    assert.doesNotMatch(message,/ATTENDANCE|40001|PT409/);
  }
  assert.equal(attendanceConflictMessage("unknown"),null);
  assert.match(attendanceConflictMessage("ATTENDANCE_WRITE_INCOMPLETE")??"",/Nenhuma foi alterada/);
});
